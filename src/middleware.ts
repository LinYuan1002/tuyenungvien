import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { classifyRoute } from "@/lib/auth/route-policy";

type CookieToSet = {
  name: string;
  value: string;
  options: CookieOptions;
};

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const routeKind = classifyRoute(pathname);

  if (routeKind === "public_asset") {
    return NextResponse.next();
  }

  // Allow explicitly public endpoints (health & HMAC-authenticated webhooks) without session lookup
  if (
    routeKind === "public_route" &&
    pathname !== "/login"
  ) {
    return NextResponse.next();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !publishableKey) {
    if (routeKind === "protected_api") {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "AUTH_CONFIG_ERROR",
            message: "Thiếu cấu hình Supabase Auth trên server.",
          },
        },
        { status: 503 }
      );
    }
    // Fail-closed for protected pages (never bypass auth on missing config).
    if (pathname === "/login") {
      return NextResponse.next();
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    return NextResponse.redirect(loginUrl);
  }

  // Performance: protected API route handlers already verify the session
  // themselves via requireAuth/requirePermission/requireRole (and persist
  // refreshed cookies in Route Handlers). Skipping the duplicate Supabase Auth
  // network round-trip here cuts latency on every interactive fetch and inbox
  // poll without relaxing authorization.
  const skipDuplicateApiAuth: boolean = routeKind === "protected_api";
  if (skipDuplicateApiAuth) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, publishableKey, {
    cookieOptions: {
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: CookieToSet[]) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  // Always verify session with Supabase Auth server (never trust getSession() alone)
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Redirect signed-in users away from /login
  if (pathname === "/login") {
    if (user) {
      const redirectUrl = request.nextUrl.clone();
      redirectUrl.pathname = "/";
      redirectUrl.search = "";
      return NextResponse.redirect(redirectUrl);
    }
    return response;
  }

  if (!user) {
    // Defense-in-depth: API routes are skipped above, but this keeps the
    // middleware fail-closed if route classification ever changes.
    if (routeKind === "protected_api") {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "UNAUTHENTICATED",
            message:
              "Yêu cầu đăng nhập để truy cập API này. Phiên làm việc không tồn tại hoặc đã hết hạn.",
          },
        },
        { status: 401 }
      );
    }

    const hadAuthCookie = request.cookies
      .getAll()
      .some((c) => c.name.includes("auth-token"));
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    if (hadAuthCookie) {
      loginUrl.searchParams.set("reason", "session_expired");
    }
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
