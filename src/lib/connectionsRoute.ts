// The tabs of Settings › Connections, by direction, and the route that opens one: kept apart from the page so a link anywhere in the app can name a tab without loading the settings page.
export const CONNECTION_TABS = [
  { id: 'this-mac', label: 'Control this Mac' },
  { id: 'other', label: 'Control other devices' },
] as const;
export type ConnectionTab = (typeof CONNECTION_TABS)[number]['id'];

/** The tab a route names today: the SSH tab of a saved route or an old link is part of Control other devices. */
export const tabNamed = (tab: string | undefined) => (tab === 'ssh' ? 'other' : tab);

/** The route that opens Settings › Connections on one tab. */
export const connectionsRoute = (tab: ConnectionTab) => ({
  name: 'settings' as const,
  section: 'connections',
  tab,
});

/** The route that opens Settings › Connections at one machine's row. */
export const machineRoute = (machineId: string) => ({
  ...connectionsRoute('other'),
  machine: machineId,
});
