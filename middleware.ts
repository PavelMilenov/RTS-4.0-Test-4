import { NextResponse, type NextRequest } from "next/server";
import { createMiddlewareClient } from "@supabase/auth-helpers-nextjs";
import type { Profile } from "@/lib/types";
import { demoModeEnabled, demoProfileFromRole } from "@/lib/demo";

const publicPaths = ["/login"];

function isPublicAsset(pathname: string) {
  return (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/mapchart-placeholder.svg") ||
    pathname.match(/\.(png|jpg|jpeg|svg|ico|webp|css|js)$/)
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublicAsset(pathname)) {
    return NextResponse.next();
  }

  const response = NextResponse.next();

  if (demoModeEnabled) {
    const auth = request.headers.get("authorization");
    const headerProfile = auth?.startsWith("Demo ")
      ? demoProfileFromRole(auth.split(" ")[1], auth.split(" ")[2])
      : null;
    const profile = demoProfileFromRole(
      request.cookies.get("rts_demo_role")?.value,
      request.cookies.get("rts_demo_nation_id")?.value
    ) ?? headerProfile;

    if (!profile) {
      if (pathname === "/login") return response;
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }

    if (pathname === "/login") {
      const url = request.nextUrl.clone();
      url.pathname = profile.role === "admin" ? "/admin" : "/dashboard";
      url.search = "";
      return NextResponse.redirect(url);
    }

    if (pathname.startsWith("/admin") && profile.role !== "admin") {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      url.search = "";
      return NextResponse.redirect(url);
    }

    return response;
  }

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    if (pathname === "/login") return response;
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("error", "missing-env");
    return NextResponse.redirect(url);
  }

  try {
    const supabase = createMiddlewareClient({ req: request, res: response });
    const {
      data: { session }
    } = await supabase.auth.getSession();

    if (!session) {
      if (publicPaths.includes(pathname)) return response;
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", session.user.id)
      .maybeSingle<Profile>();

    if (!profile) {
      if (pathname === "/login") return response;
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("error", "missing-profile");
      return NextResponse.redirect(url);
    }

    if (pathname === "/login") {
      const url = request.nextUrl.clone();
      url.pathname = profile.role === "admin" ? "/admin" : "/dashboard";
      url.search = "";
      return NextResponse.redirect(url);
    }

    if (pathname.startsWith("/admin") && profile.role !== "admin") {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      url.search = "";
      return NextResponse.redirect(url);
    }

    return response;
  } catch {
    if (pathname === "/login") return response;
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("error", "auth-config");
    return NextResponse.redirect(url);
  }
}

export const config = {
  matcher: ["/((?!api/health).*)"]
};
