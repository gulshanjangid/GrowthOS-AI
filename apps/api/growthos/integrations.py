"""Connector contract. Provider enablement requires a verified deployment adapter."""
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Protocol

from fastapi import APIRouter, Depends

from .auth import need
from .db import Actor, tenant

router = APIRouter(tags=["Integrations"])


@dataclass(frozen=True)
class Connector:
    id: str
    name: str
    category: str
    protocol: str
    documentation: str


CATALOG = (
    Connector("google-sheets", "Google Sheets", "Data", "OAuth 2.0", "https://developers.google.com/workspace/sheets/api"),
    Connector("gmail", "Gmail", "Messaging", "OAuth 2.0", "https://developers.google.com/workspace/gmail/api"),
    Connector("zoho-crm", "Zoho CRM", "CRM", "OAuth 2.0", "https://www.zoho.com/crm/developer/docs/api/v8/"),
    Connector("meta-ads", "Meta Ads", "Advertising", "OAuth 2.0", "https://developers.facebook.com/docs/marketing-apis/"),
    Connector("google-ads", "Google Ads", "Advertising", "OAuth 2.0", "https://developers.google.com/google-ads/api/docs/start"),
    Connector("shopify", "Shopify", "Commerce", "OAuth 2.0", "https://shopify.dev/docs/api/admin-graphql"),
    Connector("woocommerce", "WooCommerce", "Commerce", "REST API keys", "https://woocommerce.github.io/woocommerce-rest-api-docs/"),
    Connector("whatsapp-business", "WhatsApp Business", "Messaging", "Meta Cloud API", "https://developers.facebook.com/docs/whatsapp/cloud-api"),
    Connector("quickbooks", "QuickBooks Online", "Accounting", "OAuth 2.0", "https://developer.intuit.com/app/developer/qbo/docs/get-started"),
)


@dataclass(frozen=True)
class Verification:
    external_account_id: str
    scopes: frozenset[str]
    verified_at: datetime


@dataclass(frozen=True)
class ConnectionContext:
    organization_id: str
    credential_reference: str
    requested_scopes: frozenset[str]


class ProviderAdapter(Protocol):
    def verify(self, context: ConnectionContext) -> Verification:
        """Resolve the secret server-side and verify account and scopes against the official API."""

    def read_page(self, context: ConnectionContext, resource: str, cursor: str | None) -> tuple[list, str | None]:
        """Read one bounded page from an explicitly allowed resource."""

    def verify_webhook(self, body: bytes, signature: str, timestamp: str) -> str:
        """Verify an official webhook signature and return its stable event ID."""


# Only instantiate audited deployment adapters here. A catalog entry alone grants no access.
ADAPTERS: dict[str, ProviderAdapter] = {}


@router.get("/integrations")
def integrations(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        verified = {row["provider"]: row["verified_at"] for row in connection.execute(
            "SELECT provider,verified_at FROM integrations WHERE org_id=%s AND verified_at IS NOT NULL", (user.org_id,)
        )}
    return [
        {**asdict(connector), "status": "connected" if connector.id in ADAPTERS and connector.id in verified else "awaiting_configuration"}
        for connector in CATALOG
    ]
