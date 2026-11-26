export function beamTokenTemplateUrl(): string {
  const permissions = [
    { key: "workers_scripts", type: "edit" },
    { key: "workers_routes", type: "edit" },
    { key: "dns", type: "edit" },
    { key: "account_settings", type: "read" },
  ];
  const params = new URLSearchParams({
    permissionGroupKeys: JSON.stringify(permissions),
    accountId: "*",
    zoneId: "all",
    name: "beam",
  });
  return `https://dash.cloudflare.com/profile/api-tokens?${params.toString()}`;
}
