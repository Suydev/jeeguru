import type { AuthStatus } from '@/lib/auth'

export type RouteClass = 'public' | 'auth-only' | 'app'
export type RouteId = 'walk-fixture' | 'qis-fixture' | 'drill-fixture' | 'fixture' | 'login' | 'signup' | 'forgot-password' | 'reset-password' | 'claim' | 'magic-link' | 'invite' | 'auth-callback' | 'admin' | 'app'

type RouteMatch =
  | { hash: string }
  | { hashPrefix: string }
  | { pathname: string }
  | { default: true }

export interface RouteDefinition {
  id: RouteId
  class: RouteClass
  match: RouteMatch
}

/**
 * The single route classification table. Put future routes here; the default
 * entry protects every app route that is not explicitly public or auth-only.
 * Exact matches precede prefixes, and the default entry must stay last.
 */
export const ROUTE_TABLE: readonly RouteDefinition[] = [
  { id: 'walk-fixture', class: 'public', match: { hash: '#/fixture/walk' } },
  { id: 'qis-fixture', class: 'public', match: { hash: '#/fixture/qis' } },
  { id: 'drill-fixture', class: 'public', match: { hash: '#/fixture/drill-functions' } },
  { id: 'fixture', class: 'public', match: { hashPrefix: '#/fixture/' } },
  { id: 'login', class: 'auth-only', match: { pathname: '/login' } },
  { id: 'signup', class: 'auth-only', match: { pathname: '/signup' } },
  { id: 'forgot-password', class: 'auth-only', match: { pathname: '/forgot-password' } },
  { id: 'claim', class: 'auth-only', match: { pathname: '/claim' } },
  // The reset page must render whoever opens the email link — signed in
  // or not — so it is public, unlike the other auth pages.
  { id: 'reset-password', class: 'public', match: { pathname: '/reset-password' } },
  { id: 'magic-link', class: 'auth-only', match: { pathname: '/magic-link' } },
  // Email-link landings render whoever opens the mail, signed in or not.
  { id: 'invite', class: 'public', match: { pathname: '/invite' } },
  { id: 'auth-callback', class: 'public', match: { pathname: '/auth/callback' } },
  // Super-admin panel: signed-in only here; the server hard-checks
  // the owner email and gives non-admins nothing.
  { id: 'admin', class: 'app', match: { pathname: '/admin' } },
  { id: 'app', class: 'app', match: { default: true } },
]

function matches(match: RouteMatch, pathname: string, hash: string): boolean {
  if ('hash' in match) return hash === match.hash
  if ('hashPrefix' in match) return hash.startsWith(match.hashPrefix)
  if ('pathname' in match) return pathname === match.pathname
  return true
}

/** Resolve the route identity from the same table that owns classification. */
export function resolveRoute(pathname: string, hash: string): RouteDefinition {
  const route = ROUTE_TABLE.find(({ match }) => matches(match, pathname, hash))
  // ROUTE_TABLE has a final default, so this is an invariant rather than a
  // second routing rule.
  if (!route) throw new Error('Route table must end with a default route')
  return route
}

/** Pure route classification: no window access and no duplicated literals. */
export function classifyRoute(pathname: string, hash: string): RouteClass {
  return resolveRoute(pathname, hash).class
}

export type GuardDecision =
  | 'render'
  | 'hold'
  | { render: 'landing' }
  | { redirect: '/' | '/login' }

/** Pure auth decision for every route class. */
export function guardDecision(
  status: AuthStatus,
  routeClass: RouteClass,
): GuardDecision {
  if (status === 'loading') return 'hold'
  if (status === 'signed-in' && routeClass === 'auth-only') {
    return { redirect: '/' }
  }
  // A definitive 200 {authenticated:false} gates the app. An error means
  // the cloud account service is unavailable (including the supported 503
  // local-only mode), so keep the local shell usable instead of presenting
  // an account wall that cannot work.
  if (status === 'signed-out' && routeClass === 'app') {
    return { render: 'landing' }
  }
  return 'render'
}
