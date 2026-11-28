import LaptopConnect from "./LaptopConnect";

export const dynamic = "force-dynamic";

// A configured destination is handled before render. A malformed configured URL
// must be corrected by the operator; device setup is only for an unset value.
export default function PmLivePage() {
  return (
    <main className="mx-auto max-w-md space-y-3 px-6 py-16">
      <h1 className="text-2xl font-semibold">PM Live</h1>
      {process.env.PM_TAILSCALE_URL ? (
        <p>Correct <code>PM_TAILSCALE_URL</code> in the hosted app and redeploy.</p>
      ) : <LaptopConnect />}
    </main>
  );
}
