import { type Microsoft, POWER_APPS } from '@studio/microsoft';

/*
 * Connections and connectors in an environment of Power Platform, as its administrator sees them.
 */

type MyConnection = { name: string; properties: { apiId: string; displayName?: string } };

/** Deletes some of the person's own connections in an environment of Power Platform. */
export async function disconnect(
  microsoft: Microsoft,
  environmentId: string,
  which: (c: MyConnection) => boolean,
): Promise<void> {
  const where = `api-version=2016-11-01&$filter=environment eq '${environmentId}'`;
  const path = `/Microsoft.PowerApps/connections?${where}`;
  const { value } = await microsoft.power<{ value: MyConnection[] }>(POWER_APPS, 'GET', path);
  for (const { name, properties } of value.filter(which)) {
    const at = `/Microsoft.PowerApps/apis/${properties.apiId.split('/').at(-1)}/connections/${name}?${where}`;
    await microsoft.find(microsoft.power(POWER_APPS, 'DELETE', at));
  }
}

/** Deletes a connection that WIQD made. WIQD itself can't, but an administrator of Power Platform can. */
export async function removeConnector(microsoft: Microsoft, environmentId: string, name: string): Promise<void> {
  await disconnect(microsoft, environmentId, (c) => c.properties.apiId.endsWith(`/${name}`));
  const path = `/Microsoft.PowerApps/scopes/admin/environments/${environmentId}/apis/${name}?api-version=2016-11-01`;
  await microsoft.find(microsoft.power(POWER_APPS, 'DELETE', path));
}

/** Deletes a connector that Microsoft made a moment ago and then couldn't finish. Nobody can use it. */
export async function removeHalf(
  microsoft: Microsoft,
  environmentId: string,
  displayName: string,
  since: number,
): Promise<void> {
  if (!environmentId) return;
  type Made = { name: string; properties: { displayName: string; createdTime: string } };
  const path = `/Microsoft.PowerApps/scopes/admin/environments/${environmentId}/apis?api-version=2016-11-01`;
  const { value } = await microsoft.power<{ value: Made[] }>(POWER_APPS, 'GET', path);
  // The clocks of two computers can differ a little.
  const half = value.filter(
    ({ properties: p }) => p.displayName === displayName && Date.parse(p.createdTime) > since - 60_000,
  );
  for (const { name } of half) await removeConnector(microsoft, environmentId, name);
}
