import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/utils";
import type { ComponentProps } from "react";

export function Button({ className, variant = "secondary", asChild, ...props }:
  ComponentProps<"button"> & { variant?: "primary" | "secondary" | "ghost" | "danger"; asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return <Component data-slot="button" className={cn("button", "button-" + variant, className)} {...props} />;
}
