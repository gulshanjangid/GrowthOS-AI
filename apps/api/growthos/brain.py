from pathlib import Path
from uuid import UUID

import openai
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from psycopg.types.json import Jsonb
from pydantic import Field

from . import agents
from .auth import Form as Input, digest, need, throttle
from .db import Actor, audit, tenant, usage

router = APIRouter(tags=["Business Brain"])


class Question(Input):
    question: str = Field(min_length=3, max_length=600)
    mode: str = Field(pattern="^(search|answer)$")


def vector_literal(vector):
    return "[" + ",".join(map(str, vector)) + "]"


@router.get("/brain")
def collection(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        documents = connection.execute("""
            SELECT d.id,d.title,d.created_at,count(c.ordinal) passages,count(c.embedding) embedded
            FROM documents d LEFT JOIN document_chunks c ON (c.org_id,c.document_id)=(d.org_id,d.id)
            WHERE d.org_id=%s GROUP BY d.org_id,d.id ORDER BY d.created_at DESC LIMIT 100
        """, (user.org_id,)).fetchall()
    live = agents.provider_ready() and not user.demo
    return {"documents": documents, "answer_available": live, "engine": "OpenAI" if live else "Evidence search"}


@router.post("/brain/documents", status_code=201)
def add_document(
    request: Request, file: UploadFile = File(...), semantic: bool = Form(False),
    user: Actor = Depends(need("write")),
):
    throttle(request, "document-upload", 20, 3600, str(user.org_id))
    title = Path(file.filename or "document.txt").name
    if len(title) > 180 or Path(title).suffix.lower() not in {".txt", ".md"}:
        raise HTTPException(422, "Upload a .txt or .md file with a name up to 180 characters")
    raw = file.file.read(120_001)
    if len(raw) > 120_000:
        raise HTTPException(413, "Documents are limited to 120 KB")
    try:
        content = raw.decode("utf-8-sig").strip()
    except UnicodeError:
        raise HTTPException(422, "Upload a UTF-8 text document") from None
    if not content or "\x00" in content:
        raise HTTPException(422, "The document is empty or contains an unsupported character")
    checksum = digest(content)
    with tenant(user) as connection:
        existing = connection.execute(
            "SELECT id FROM documents WHERE org_id=%s AND digest=%s", (user.org_id, checksum)
        ).fetchone()
    if existing:
        return {"id": existing["id"], "duplicate": True}
    chunks = [content[index:index+1000] for index in range(0, len(content), 850)]
    embeddings = [None] * len(chunks)
    if semantic:
        if user.demo or not agents.provider_ready():
            raise HTTPException(409, "Semantic indexing requires an OpenAI key in a live workspace")
        if len(chunks) > 40:
            raise HTTPException(422, "Semantic indexing supports up to 34,150 characters per document")
        try:
            with agents.client() as provider:
                response = provider.embeddings.create(model="text-embedding-3-small", input=chunks)
            embeddings = [vector_literal(item.embedding) for item in sorted(response.data, key=lambda item: item.index)]
            if len(embeddings) != len(chunks):
                raise ValueError("Unexpected embedding count")
        except (openai.OpenAIError, ValueError):
            raise HTTPException(502, "The embedding provider did not return a usable result") from None
    with tenant(user) as connection:
        document = connection.execute("""
            INSERT INTO documents(org_id,title,digest) VALUES (%s,%s,%s)
            ON CONFLICT DO NOTHING RETURNING id
        """, (user.org_id, title, checksum)).fetchone()
        if not document:
            existing = connection.execute(
                "SELECT id FROM documents WHERE org_id=%s AND digest=%s", (user.org_id, checksum)
            ).fetchone()
            return {"id": existing["id"], "duplicate": True}
        with connection.cursor() as cursor:
            cursor.executemany("""
                INSERT INTO document_chunks(org_id,document_id,ordinal,content,embedding)
                VALUES (%s,%s,%s,%s,%s::vector)
            """, [(user.org_id, document["id"], index, chunk, vector)
                  for index, (chunk, vector) in enumerate(zip(chunks, embeddings), 1)])
        audit(connection, user.org_id, user.user_id, "document.ingested", document["id"], {"passages": len(chunks), "semantic": semantic})
        usage(connection, user.org_id, "documents")
    return {"id": document["id"], "passages": len(chunks), "duplicate": False}


@router.delete("/brain/documents/{id}")
def delete_document(id: UUID, user: Actor = Depends(need("write"))):
    with tenant(user) as connection:
        result = connection.execute("DELETE FROM documents WHERE org_id=%s AND id=%s", (user.org_id, id))
        if not result.rowcount:
            raise HTTPException(404, "Document not found")
        audit(connection, user.org_id, user.user_id, "document.deleted", id)
    return {"deleted": True}


def retrieve(connection, org, question, vector=None):
    args = {"org": org, "q": question, "vector": vector}
    lexical = connection.execute("""
        WITH query AS (
            SELECT to_tsquery('simple', string_agg(quote_literal(word), ' | ')) q
            FROM unnest(tsvector_to_array(to_tsvector('simple', %(q)s))) word
            WHERE length(word)>2 AND word <> ALL(ARRAY['the','what','how','when','who','can','does','and','are','for','with','our','about'])
        )
        SELECT (c.document_id::text || ':' || c.ordinal) id,d.title,c.ordinal,c.content
        FROM document_chunks c JOIN documents d ON (d.org_id,d.id)=(c.org_id,c.document_id), query
        WHERE c.org_id=%(org)s AND to_tsvector('simple',c.content) @@ query.q
        ORDER BY ts_rank(to_tsvector('simple',c.content),query.q) DESC,c.document_id,c.ordinal LIMIT 6
    """, args).fetchall()
    if vector is None:
        return lexical
    semantic = connection.execute("""
        SELECT (c.document_id::text || ':' || c.ordinal) id,d.title,c.ordinal,c.content
        FROM document_chunks c JOIN documents d ON (d.org_id,d.id)=(c.org_id,c.document_id)
        WHERE c.org_id=%(org)s AND c.embedding IS NOT NULL
          AND c.embedding <=> %(vector)s::vector < 0.75
        ORDER BY c.embedding <=> %(vector)s::vector,c.document_id,c.ordinal LIMIT 4
    """, args).fetchall()
    return list({row["id"]: row for row in semantic + lexical}.values())[:6]


def record_run(connection, user, question, status, output=None):
    agent = connection.execute(
        "INSERT INTO agents(org_id,slug) VALUES (%s,'business-brain') ON CONFLICT (org_id,slug) "
        "DO UPDATE SET slug=excluded.slug RETURNING id", (user.org_id,),
    ).fetchone()
    run = connection.execute("""
        INSERT INTO agent_runs(org_id,agent_id,objective,status,provider,output)
        VALUES (%s,%s,%s,%s,%s,%s) RETURNING id
    """, (user.org_id, agent["id"], question, status, agents.MODEL, Jsonb(output or {}))).fetchone()
    audit(connection, user.org_id, user.user_id, "agent." + status, run["id"], {"agent": "business-brain", "revision": agents.PROMPT_REVISION})
    usage(connection, user.org_id, "agent_runs")
    return run["id"]


@router.post("/brain/query")
def query(form: Question, request: Request, user: Actor = Depends(need("read"))):
    live = form.mode == "answer"
    vector = None
    if live:
        if "recommend" not in user.permissions:
            raise HTTPException(403, "Your workspace role cannot request generated answers")
        if user.demo or not agents.provider_ready():
            raise HTTPException(409, "AI answers require a configured OpenAI key in a live workspace")
        throttle(request, "brain-ai", 12, 3600, str(user.org_id))
        with tenant(user) as connection:
            indexed = connection.execute(
                "SELECT 1 FROM document_chunks WHERE org_id=%s AND embedding IS NOT NULL LIMIT 1", (user.org_id,)
            ).fetchone()
        if indexed:
            try:
                vector = vector_literal(agents.embedding(form.question))
            except openai.OpenAIError:
                raise HTTPException(502, "The semantic search provider is temporarily unavailable") from None
    with tenant(user) as connection:
        passages = retrieve(connection, user.org_id, form.question, vector)
    if not live or not passages:
        return {"mode": "search", "evidence": passages, "answer": None}
    try:
        answer, citations = agents.answer_question(form.question, passages)
    except (openai.OpenAIError, ValueError):
        with tenant(user) as connection:
            record_run(connection, user, form.question, "failed")
        raise HTTPException(502, "The AI provider did not return a verifiable answer") from None
    with tenant(user) as connection:
        run_id = record_run(connection, user, form.question, "succeeded", answer.model_dump(mode="json"))
        connection.execute("""
            INSERT INTO insights(org_id,agent_run_id,content,evidence) VALUES (%s,%s,%s,%s)
        """, (user.org_id, run_id, answer.answer, Jsonb(answer.citation_ids)))
    return {"mode": "answer", "status": answer.status, "evidence": citations, "answer": answer.answer, "run_id": run_id}


@router.get("/agents")
def workforce(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        runs = connection.execute("""
            SELECT r.id,a.slug,r.objective,r.status,r.provider,r.created_at
            FROM agent_runs r JOIN agents a ON (a.org_id,a.id)=(r.org_id,r.agent_id)
            WHERE r.org_id=%s ORDER BY r.created_at DESC LIMIT 50
        """, (user.org_id,)).fetchall()
    return {"agents": agents.DEFINITIONS, "runs": runs, "answer_available": agents.provider_ready() and not user.demo}
