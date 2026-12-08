import { setServers } from 'node:dns';
// Optional process-local resolver override for networks that reject Atlas SRV lookups.
const servers = process.env.DNS_SERVERS?.split(',').map(value => value.trim()).filter(Boolean);
if (servers?.length) setServers(servers);