// Podwatch (compact) as a sidebar panel: for every board source in the plugin's "Board sources"
// setting, a lineage tree (source → coordinator → task → worker → sub-worker, with decision gates)
// of its newest or chosen run, plus the newest messages. Orca's components panels cannot frame a web
// page, so this draws the tree itself from what src/worker.ts reads from each board server's API.
// No build step: Orca compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Callout,
  EmptyState,
  KeyValue,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Text,
  Tree,
  update,
  type PanelContext
} from 'orca'
import { collectKeys, focusFor, sourceTree, statusTone } from './lineage'
import type { BoardOverview } from './protocol'

const SETTINGS_PATH = 'Settings → Plugins → Podwatch → Board sources'
/** The run the panel follows: "<source id>~<run id>", or "active" for each source's newest run. */
const runChoice = atom('run', 'active', { persist: 'plugin' })
const overview = atom<BoardOverview | null>(null)
const live = atom<Record<string, boolean>>({})
/** The answer to the last "Show in Orca" (a tree click on the coordinator, a task or a worker). */
const jumped = atom<{ ok: boolean; message: string } | null>(null)

/** A Tree handler's value: the key itself, or `{ key }`. */
const keyOf = (v: unknown): string => (typeof v === 'string' ? v : String((v as { key?: unknown } | null)?.key ?? ''))

/** Clicking the coordinator, a task or a worker shows that agent in Orca, when this Orca allows it. */
async function showInOrca(key: string): Promise<void> {
  const data = read(overview)
  if (!data?.jump) return
  const want = focusFor(data.sources, key)
  if (!want) return
  try {
    set(jumped, await plugin.request('board.focusAgent', want))
  } catch (err) {
    set(jumped, { ok: false, message: (err as Error)?.message || String(err) })
  }
}

async function refresh(): Promise<void> {
  set(overview, await plugin.request('board.snapshot', { run: read(runChoice) }))
}

async function follow(): Promise<void> {
  await refresh()
  await plugin.request('board.watch', { run: read(runChoice) })
}

function choose(value: unknown): void {
  const run = typeof value === 'string' ? value : String((value as { value?: string })?.value ?? 'active')
  set(runChoice, run || 'active')
  void follow()
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('board.changed', () => void refresh()))
  ctx.subscriptions.push(plugin.on('board.stream', ({ source, connected }) => update(live, (m) => ({ ...m, [source]: connected }))))
  ctx.subscriptions.push(plugin.on('board.sources.changed', () => (set(runChoice, 'active'), void follow())))
  void follow()
}

export default function Panel() {
  const data = read(overview)
  const choice = read(runChoice)
  const liveBy = read(live)
  const jumpedNow = read(jumped)
  if (data === null) return <Spinner label="Loading Podwatch" />
  const reachable = data.sources.filter((s) => s.snapshot.ok)
  const failed = data.sources.filter((s) => !s.snapshot.ok)
  const options = [
    { value: 'active', label: 'Newest run of each source' },
    ...reachable.flatMap((s) => (s.snapshot.ok ? s.snapshot.runs : []).map((r) => ({ value: `${s.id}~${r.id}`, label: `${s.label} · ${r.objective}` })))
  ]
  const items = sourceTree(data.sources, liveBy)
  const messages = reachable
    .flatMap((s) => (s.snapshot.ok ? s.snapshot.messages.map((m) => ({ ...m, source: s.label, key: `${s.id}:${m.seq}` })) : []))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, 12)
  return (
    <Stack gap="md">
      {failed.map((s) => (
        <Callout key={s.id} tone="danger" title={s.address === 'local' ? `${s.label}: cannot read this desktop's runs` : `${s.label}: board server not reachable`} icon="error">
          <Text size="sm">{s.snapshot.ok ? '' : s.snapshot.error}</Text>
        </Callout>
      ))}
      {failed.length ? (
        <Row gap="sm" wrap>
          {failed.some((s) => s.address !== 'local') ? <Text muted size="xs">{`Change the addresses in ${SETTINGS_PATH}.`}</Text> : null}
          <Button icon="refresh" onPress={() => void follow()}>
            Retry
          </Button>
        </Row>
      ) : null}
      {reachable.length ? <Select label="Run" labelHidden value={choice} options={options} onChange={choose} /> : null}
      {reachable.length && reachable.every((s) => s.snapshot.ok && s.snapshot.run === null) ? (
        <EmptyState title="No runs yet" description="The board sources have no orchestration runs to show." icon="blocks" />
      ) : null}
      {reachable.map((s) =>
        s.snapshot.ok && s.snapshot.run ? (
          <Row key={s.id} gap="xs" wrap>
            <Badge tone={liveBy[s.id] ? 'success' : 'neutral'}>{`${s.label}: ${liveBy[s.id] ? 'live' : 'idle'}`}</Badge>
            {Object.entries(s.snapshot.run.taskCounts).map(([status, n]) => (
              <Badge key={status} tone={statusTone(status)}>
                {`${n} ${status}`}
              </Badge>
            ))}
            <Badge tone="accent">{`${s.snapshot.run.activeWorkers} active`}</Badge>
            {s.snapshot.run.pendingGates > 0 ? <Badge tone="warning">{`${s.snapshot.run.pendingGates} gate open`}</Badge> : null}
          </Row>
        ) : null
      )}
      <Tree
        label="Lineage"
        items={items}
        defaultExpanded={collectKeys(items)}
        maxHeight="lg"
        onSelect={(v: unknown) => void showInOrca(keyOf(v))}
        onAction={(v: unknown) => void showInOrca(keyOf(v))}
      />
      {data.jump ? <Text muted={!jumpedNow} size="xs" tone={jumpedNow && !jumpedNow.ok ? 'warning' : undefined}>{jumpedNow ? jumpedNow.message : 'Click the coordinator, a task or a worker to show it in Orca.'}</Text> : null}
      {messages.length ? (
        <List label="Latest messages">
          {messages.map((m) => (
            <ListItem key={m.key} title={m.subject || m.type} description={`${m.source} · #${m.seq} ${m.type} · ${m.from} → ${m.to}`} />
          ))}
        </List>
      ) : null}
      <KeyValue items={data.sources.map((s) => ({ label: s.label, value: s.address === 'local' ? 'local (this desktop, no server)' : s.address ?? 'address refused', code: true }))} />
    </Stack>
  )
}
