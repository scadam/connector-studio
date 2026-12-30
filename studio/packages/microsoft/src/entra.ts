import { AzureError, type Microsoft } from './client.ts';
import { patiently } from './waiting.ts';

/*
 * Applications in Microsoft Entra, and what one may do at another in somebody's name.
 */

export interface Principal {
  id: string;
  oauth2PermissionScopes: { id: string; value: string }[];
}

/**
 * What an application offers in this tenant. Some of Microsoft's own appear only when they are first needed, so this
 * makes sure that it exists.
 */
export async function principalOf(microsoft: Microsoft, appId: string): Promise<Principal> {
  const read = () =>
    microsoft.find(
      microsoft.graph<Principal>('GET', `/v1.0/servicePrincipals(appId='${appId}')?$select=id,oauth2PermissionScopes`),
    );
  const found = await read();
  if (found) return found;
  await patiently(() => microsoft.graph('POST', '/v1.0/servicePrincipals', { appId }), {
    // A second attempt may find that the first one worked.
    worth: (error) =>
      !(error instanceof AzureError && /already in use|conflict/i.test(`${error.code} ${error.message}`)),
  }).catch((error: unknown) => {
    if (!/already in use/i.test(String(error))) throw error;
  });
  return patiently(async () => {
    const created = await read();
    if (!created) throw new Error('Microsoft Entra is still creating an application.');
    return created;
  });
}

/** Finds an application in the tenant and waits until it offers the permissions that are needed. */
export const offering = (microsoft: Microsoft, appId: string, wanted: string[]): Promise<Principal> =>
  patiently(async () => {
    const principal = await principalOf(microsoft, appId);
    const missing = wanted.filter((v) => !principal.oauth2PermissionScopes.some((s) => s.value === v));
    if (missing.length) throw new Error(`This tenant doesn't offer the permission ${missing.join(', ')} yet.`);
    return principal;
  });

/**
 * Records that one app may use another in somebody's name: in the name of one person, or of everybody when there is no
 * `personId`. Returns false when that was so already.
 */
export const grant = (
  microsoft: Microsoft,
  clientId: string,
  resourceId: string,
  wanted: string[],
  personId = '',
): Promise<boolean> =>
  patiently(async () => {
    type Grant = { id: string; resourceId: string; consentType: string; principalId: string | null; scope: string };
    const { value } = await microsoft.graph<{ value: Grant[] }>(
      'GET',
      `/v1.0/oauth2PermissionGrants?$filter=clientId eq '${clientId}'`,
    );
    const known = value.find(
      (g) => g.resourceId === resourceId && (personId ? g.principalId === personId : g.consentType === 'AllPrincipals'),
    );
    const held = known?.scope.split(' ').filter(Boolean) ?? [];
    if (wanted.every((s) => held.includes(s))) return false;
    const scope = [...new Set([...held, ...wanted])].join(' ');
    if (known) await microsoft.graph('PATCH', `/v1.0/oauth2PermissionGrants/${known.id}`, { scope });
    else {
      const who = personId ? { consentType: 'Principal', principalId: personId } : { consentType: 'AllPrincipals' };
      await microsoft.graph('POST', '/v1.0/oauth2PermissionGrants', { clientId, ...who, resourceId, scope });
    }
    return true;
  });

/** Agrees, for everyone, that one app may use another one, which can be new. Returns false when that was so already. */
export async function agree(
  microsoft: Microsoft,
  caller: string,
  resource: string,
  wanted: string[],
): Promise<boolean> {
  const { id } = await principalOf(microsoft, caller);
  return grant(microsoft, id, (await offering(microsoft, resource, wanted)).id, wanted);
}
