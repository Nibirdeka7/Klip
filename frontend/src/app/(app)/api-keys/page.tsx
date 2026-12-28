'use client';

import {Check, Copy, KeyRound, Plus, Trash2} from 'lucide-react';
import {useCallback, useEffect, useState, type FormEvent} from 'react';

import {Button} from '@/components/ui/button';
import {Card} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Skeleton} from '@/components/ui/skeleton';
import {api, API_URL} from '@/lib/api';
import type {ApiKeySummary, CreatedApiKey} from '@/lib/types';

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<ApiKeySummary[] | null>(null);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setKeys((await api<{apiKeys: ApiKeySummary[]}>('/v1/api-keys')).apiKeys);
  }, []);

  useEffect(() => {
    void load().catch(() => setKeys([]));
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    const key = await api<CreatedApiKey>('/v1/api-keys', {
      method: 'POST',
      body: JSON.stringify({name}),
    });
    setCreated(key);
    setCopied(false);
    setName('');
    await load();
  }

  async function revoke(id: string) {
    await api(`/v1/api-keys/${id}`, {method: 'DELETE'});
    await load();
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-7">
      <div>
        <h1 className="text-[20px] font-medium tracking-[-0.02em] text-[#EDEDED]">API Keys</h1>
        <p className="mt-0.5 text-[13.5px] text-zinc-400">
          Authenticate server-to-server video ingestion with{' '}
          <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[12px] text-[#EDEDED]">
            klip_
          </code>{' '}
          bearer tokens.
        </p>
      </div>

      {/* Create Key Form */}
      <Card className="p-5">
        <form onSubmit={create} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor="key-name">Key name</Label>
            <Input
              id="key-name"
              required
              placeholder="Production ingest server"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type="submit" size="md">
            <Plus className="size-3.5" strokeWidth={1.75} /> Create key
          </Button>
        </form>
      </Card>

      {/* One-time Key Reveal Callout */}
      {created && (
        <Card className="flex flex-col gap-3.5 border-white/[0.18] p-5">
          <p className="text-[13.5px] font-medium text-[#EDEDED]">
            API key generated — copy it now; it will only be shown once.
          </p>

          <div className="flex items-center gap-2">
            <code className="flex-1 truncate rounded-lg border border-white/[0.08] bg-[#0C0C0E] px-3 py-2 font-mono text-[12.5px] text-[#EDEDED]">
              {created.key}
            </code>
            <Button
              variant="secondary"
              size="md"
              className="w-[90px] shrink-0"
              onClick={() => {
                void navigator.clipboard.writeText(created.key);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? (
                <>
                  <Check className="size-3.5 text-[#34D399]" strokeWidth={2} /> Copied
                </>
              ) : (
                <>
                  <Copy className="size-3.5" strokeWidth={1.75} /> Copy
                </>
              )}
            </Button>
          </div>

          <pre className="overflow-x-auto rounded-lg border border-white/[0.07] bg-[#0C0C0E] p-3 font-mono text-[12px] text-zinc-400">
            {`curl ${API_URL}/v1/videos \\\n  -H "Authorization: Bearer ${created.prefix}…"`}
          </pre>
        </Card>
      )}

      {/* Keys Table */}
      {keys === null ? (
        <Card className="divide-y divide-white/[0.06] p-0">
          <div className="p-4">
            <Skeleton className="h-7 w-full" />
          </div>
          <div className="p-4">
            <Skeleton className="h-7 w-full" />
          </div>
        </Card>
      ) : keys.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 border-dashed py-14 text-center">
          <KeyRound className="size-5 text-zinc-500" strokeWidth={1.75} />
          <p className="text-[13.5px] font-medium text-[#EDEDED]">No active API keys</p>
          <p className="text-[13px] text-zinc-500">
            Create a key above to authenticate API requests from your backend.
          </p>
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b border-white/[0.06] text-[11px] font-medium tracking-[0.06em] text-zinc-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Name</th>
                  <th className="px-4 py-3">Prefix</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3">Last used</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-[13.5px]">
                {keys.map((k) => (
                  <tr key={k.id} className="transition-colors hover:bg-white/[0.02]">
                    <td className="px-5 py-3.5 font-medium text-[#EDEDED]">{k.name}</td>
                    <td className="px-4 py-3.5">
                      <code className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[12px] text-zinc-300">
                        {k.prefix}••••
                      </code>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[12.5px] tabular-nums text-zinc-500">
                      {new Date(k.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[12.5px] tabular-nums text-zinc-500">
                      {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never used'}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Button
                        variant="ghost-danger"
                        size="sm"
                        aria-label={`Revoke ${k.name}`}
                        onClick={() => void revoke(k.id)}
                      >
                        <Trash2 className="size-3.5" strokeWidth={1.75} /> Revoke
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
