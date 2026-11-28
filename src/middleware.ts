import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { pmLaptopUrl } from "@/features/pm-live/laptopUrl";

// Gate the hosted PM Command Center behind the same Supabase login as the rest
// of the app. The console is served as a static page (public/pm.html, exposed at
// /pm via the next.config rewrite) with all its data embedded in the HTML — so
// without this anyone who knew the URL could read every PM doc without logging
// in. The matcher below is scoped to /pm, /pm.html, and /pm/live; no other
// route runs through middleware, so this has zero effect on the rest of the app.
//
// /pm.html is also gated because it is accessible as a raw static file. /pm/live
// authenticates the bookmark before directing the phone to the private laptop.
export async function middleware(request: NextRequest) {
  const response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value;
        },
        set(name: string, value: string, options: Record<string, unknown>) {
          response.cookies.set({ name, value, ...options });
        },
        remove(name: string, options: Record<string, unknown>) {
          response.cookies.set({ name, value: "", ...options });
        },
      },
    },
  );

  // getUser() revalidates the JWT with Supabase (unlike getSession(), which only
  // trusts the local cookie) — the correct choice for an access gate.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const attempted = request.nextUrl.pathname + request.nextUrl.search;
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("redirect", attempted);
    return NextResponse.redirect(url);
  }

  if (request.nextUrl.pathname === "/pm/live") {
    const laptop = pmLaptopUrl(process.env.PM_TAILSCALE_URL, request.nextUrl.searchParams);
    if (laptop) {
      const handoff = NextResponse.redirect(laptop);
      for (const cookie of response.cookies.getAll()) handoff.cookies.set(cookie);
      handoff.headers.set("Cache-Control", "private, no-store");
      handoff.headers.set("Referrer-Policy", "no-referrer");
      return handoff;
    }
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
  }

  return response;
}

export const config = {
  matcher: ["/pm", "/pm.html", "/pm/live"],
};
