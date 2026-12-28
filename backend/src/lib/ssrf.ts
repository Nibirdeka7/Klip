import {lookup as dnsLookup, type LookupAddress} from 'node:dns';
import {lookup} from 'node:dns/promises';
import {isIP, type LookupFunction} from 'node:net';

/** Loopback, private, link-local (cloud metadata), CGNAT, and unique-local ranges. */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 6) {
    const a = address.toLowerCase();
    if (a === '::1' || a === '::') return true;
    if (a.startsWith('fc') || a.startsWith('fd') || a.startsWith('fe80')) return true;
    const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateAddress(mapped[1] ?? '') : false;
  }
  const [a = 0, b = 0] = address.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/**
 * Resolves the target hostname and refuses private addresses unless
 * `allowPrivate` is enabled (local development).
 */
export async function assertPublicUrl(url: string, allowPrivate: boolean): Promise<void> {
  const {hostname, protocol} = new URL(url);
  if (protocol !== 'https:' && protocol !== 'http:') throw new Error('Only http(s) URLs');
  if (allowPrivate) return;
  const host = hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{address: host}] : await lookup(host, {all: true});
  for (const {address} of addresses) {
    if (isPrivateAddress(address)) throw new Error(`${hostname} resolves to a private address`);
  }
}

/**
 * DNS lookup function that rejects private addresses at connect time to
 * prevent DNS rebinding attacks.
 */
export function guardedLookup(allowPrivate: boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, {...options, all: true}, (err, addresses) => {
      if (err) return callback(err, '', 0);
      const list = addresses as LookupAddress[];
      const bad = !allowPrivate && list.find((a) => isPrivateAddress(a.address));
      if (bad) {
        return callback(new Error(`${hostname} resolves to private address ${bad.address}`), '', 0);
      }
      if (options.all) return callback(null, list as never, 0);
      const first = list[0];
      if (!first) return callback(new Error(`No address for ${hostname}`), '', 0);
      callback(null, first.address, first.family);
    });
  };
}
