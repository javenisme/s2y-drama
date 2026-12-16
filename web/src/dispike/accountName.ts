/** Display-only profile fields; never used to establish account identity. */
export function accountFirstName(user: { user_metadata?: Record<string, unknown>; email?: string } | null | undefined): string | undefined {
  const meta = user?.user_metadata;
  for (const key of ['first_name', 'given_name', 'firstName', 'display_name', 'full_name', 'name']) {
    const value = meta?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim().split(/\s+/)[0];
  }
  return user?.email?.split('@')[0] || undefined;
}
