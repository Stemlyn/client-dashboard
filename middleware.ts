import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Only checks presence, not signature validity — full verification happens
// in getSessionUser() (core/auth/session.ts), which every protected route
// already calls. This is a cheap first gate, not the source of truth.
const DEMO_SESSION_COOKIE = 'demo_session';

// Everything rendered inside app/(dashboard)/* requires a session. Listed
// explicitly (rather than "everything except /login") so a new top-level
// route added outside the dashboard group doesn't accidentally become
// protected or unprotected by default.
const PROTECTED_PREFIXES = [
    '/dashboard',
    '/escalations',
    '/team',
    '/email',
    '/leads',
    '/support',
    '/customers',
    '/settings',
];

export function middleware(request: NextRequest) {
    const { pathname } = request.nextUrl;

    // Check if the user is trying to access a protected route
    if (PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'))) {
        const session = request.cookies.get(DEMO_SESSION_COOKIE);

        if (!session) {
            // Redirect to login if no session is found
            const url = new URL('/login', request.url);
            return NextResponse.redirect(url);
        }
    }

    // Redirect logged-in users away from login page
    if (pathname === '/login') {
        const session = request.cookies.get(DEMO_SESSION_COOKIE);
        if (session) {
            const url = new URL('/dashboard', request.url);
            return NextResponse.redirect(url);
        }
    }

    return NextResponse.next();
}

export const config = {
    matcher: [
        /*
         * Match all request paths except for the ones starting with:
         * - api (API routes)
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico (favicon file)
         * - public (public files)
         */
        '/((?!api|_next/static|_next/image|favicon.ico|public).*)',
    ],
};
