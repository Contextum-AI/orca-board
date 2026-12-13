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
import { collectKeys, focusFor, runBadges, runOptions, sourceTree } from './lineage'
import type { BoardOverview } from './protocol'

const SETTINGS_PATH = 'Settings → Plugins → Podwatch → Board sources'
/** The run the panel follows: "<source id>~<run id>", or "active" for each source's newest run. */
const runChoice = atom('run', 'active', { persist: 'plugin' })
const overview = atom<BoardOverview | null>(null)
const live = atom<Record<string, boolean>>({})
/** When the overview was read, and the clock: their difference keeps the run time of live workers going. */
const readAt = atom(0)
const clock = atom(0)
const CLOCK_MS = 30_000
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
  const answer = await plugin.request('board.snapshot', { run: read(runChoice) })
  const at = Date.now()
  set(readAt, at)
  set(clock, at)
  set(overview, answer)
}

/** This panel's id while it is open: the worker follows the sources for it (board.watch), and for nobody else. */
let viewer: string | null = null

/** Asks the worker to follow the chosen run for this panel, or to go on. False when it had not been following. */
async function watch(): Promise<boolean> {
  if (!viewer) return true
  return (await plugin.request('board.watch', { viewer, run: read(runChoice) })).renewed
}

async function follow(): Promise<void> {
  await refresh()
  await watch()
}

/** Every CLOCK_MS: the clock goes on and the lease is renewed; after a gap (a computer that slept) read again. */
async function tick(): Promise<void> {
  set(clock, Date.now())
  if (!(await watch())) await refresh()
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
  const id = (viewer = `compact-${Math.random().toString(36).slice(2, 12)}`)
  const ticking = setInterval(() => void tick().catch(() => {}), CLOCK_MS)
  ctx.subscriptions.push({
    dispose: () => {
      clearInterval(ticking)
      if (viewer === id) viewer = null
      void plugin.request('board.unwatch', { viewer: id }).catch(() => {})
    }
  })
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
  const options = runOptions(data.sources)
  const items = sourceTree(data.sources, liveBy, Math.max(0, (read(clock) - read(readAt)) / 1000))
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
            {runBadges(s.snapshot).map((b) => (
              <Badge key={b.key} tone={b.tone}>
                {b.text}
              </Badge>
            ))}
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
