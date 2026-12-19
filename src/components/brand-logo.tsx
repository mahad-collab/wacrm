import Image from "next/image";
import { cn } from "@/lib/utils";

export function BrandLogo({ className }: { className?: string }) {
  return (
    <span className={cn("block", className)}>
      <Image src="/logo-dark.png" alt="Puma Energy" width={544} height={94}
        className="h-auto w-full [html[data-mode=light]_&]:hidden" />
      <Image src="/logo.png" alt="Puma Energy" width={544} height={94}
        className="hidden h-auto w-full [html[data-mode=light]_&]:block" />
    </span>
  );
}