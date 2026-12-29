import { NetworkLogo } from "@/components/dashboard/NetworkLogo";

/**
 * A payment network's name with its real logo beside it. The marks
 * belong to the networks and are shown untouched on purpose — that
 * recognition is the entire point of displaying the network at all.
 */
export function NetworkTag({ network, className = "" }: { network: string | null; className?: string }) {
  if (!network) return <span className={`type-mono text-gray-500 ${className}`}>—</span>;
  return (
    <span className={`inline-flex items-center gap-1.5 type-mono ${className}`}>
      <NetworkLogo network={network} className="h-[1.05em] w-auto shrink-0" />
      {network}
    </span>
  );
}
