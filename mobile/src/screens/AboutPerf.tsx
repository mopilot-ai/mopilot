// Settings › About's performance log: a switch (off at every launch), and while it is on the numbers it has counted: JS and UI frames over 25 and 50 ms, JS stalls, touch to first commit, renders per screen, the newest picks, videos and uploads, and the last notes (the jump arrow's decisions). Counts, milliseconds and offsets only.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Share } from 'react-native';
import { Group, GroupItem, GroupLabel } from '../components/Grouped';
import { liveNetCounts, onLiveNetCounts } from '../presentation/liveWatch';
import { perf, type PerfReport } from '../perfLog';
import { SURFACE_AVAILABLE, setOlderChatScroll, useOlderChatScroll } from '../chat/scrollPath';
import { setNativeReply, useNativeReply } from '../presentation/nativeReply';
import { pickLine, uploadLine, videoLine } from '../presentation/perfLines';
import { t } from '../ui/i18n';

/** How many of the newest video and pick lines the screen shows. */
const SHOWN = 6;
/** The newest `count` notes, each with its place in the whole list (1 is the first ever noted), which is also its key. */
const numbered = <T,>(notes: readonly T[], count: number): [number, T][] =>
  notes.slice(-count).map((note, i, shown) => [notes.length - shown.length + i + 1, note]);
const frames = (f: PerfReport['js']) => t('perf.frames', { total: f.total, slow: f.over25, over: f.over50 });

/** `developer`: a development build, which alone offers the switches that are not for a store build. */
export function AboutPerf({ developer = false }: { developer?: boolean }) {
  const on = useSyncExternalStore(perf.subscribe, () => perf.enabled);
  const tracing = useSyncExternalStore(perf.subscribe, () => perf.tracing);
  const net = useSyncExternalStore(onLiveNetCounts, liveNetCounts);
  const older = useOlderChatScroll();
  const native = useNativeReply();
  const [report, setReport] = useState<PerfReport | null>(null);
  useEffect(() => {
    if (!on) return setReport(null);
    setReport(perf.report());
    const id = setInterval(() => setReport(perf.report()), 1000);
    return () => clearInterval(id);
  }, [on]);
  return (
    <>
      <GroupLabel>{t('perf.title')}</GroupLabel>
      <Group>
        <GroupItem
          key="switch"
          title={t('perf.record')}
          value={on ? t('perf.on') : t('perf.off')}
          detail={t('perf.note')}
          onPress={() => (on ? perf.end() : perf.start())}
        />
        {/* the way to compare the native chat scroll with the older follower on a phone; read when a chat opens */}
        {developer && SURFACE_AVAILABLE && (
          <GroupItem
            key="scroll"
            title={t('perf.scroll')}
            value={older ? t('perf.off') : t('perf.on')}
            detail={t('perf.scrollNote')}
            onPress={() => setOlderChatScroll(!older)}
          />
        )}
        {developer && (
          <GroupItem
            key="nativeReply"
            title={t('perf.nativeReply')}
            value={native ? t('perf.on') : t('perf.off')}
            detail={t('perf.nativeReplyNote')}
            onPress={() => setNativeReply(!native)}
          />
        )}
        {report && (
          <GroupItem
            key="trace"
            title={t('perf.trace')}
            value={tracing ? t('perf.on') : t('perf.off')}
            detail={t('perf.traceNote')}
            onPress={() => perf.trace(!tracing)}
          />
        )}
        <GroupItem
          key="live"
          title={t('perf.live')}
          value={t('perf.liveValue', { missed: net.missed, quiet: net.quiet })}
          detail={t('perf.liveNote')}
          stack
        />
        {report && <GroupItem key="js" title={t('perf.js')} value={frames(report.js)} />}
        {report && <GroupItem key="ui" title={t('perf.ui')} value={frames(report.ui)} />}
        {report && (
          <GroupItem
            key="stalls"
            title={t('perf.stalls')}
            value={t('perf.stallsValue', { count: report.stalls.count, worst: report.stalls.worst })}
          />
        )}
        {report && (
          <GroupItem
            key="touch"
            title={t('perf.touch')}
            value={t('perf.touchValue', { count: report.touch.count, median: report.touch.median, worst: report.touch.worst })}
          />
        )}
        {report && (
          <GroupItem
            key="frame"
            title={t('perf.frame')}
            value={t('perf.frameValue', {
              count: report.touch.frame.count,
              median: report.touch.frame.median,
              worst: report.touch.frame.worst,
              none: report.touch.noCommit,
            })}
          />
        )}
        {report && (
          <GroupItem
            key="queue"
            title={t('perf.queue')}
            value={t('perf.queueValue', { median: report.touch.queue.median, worst: report.touch.queue.worst })}
          />
        )}
        {report &&
          Object.entries(report.renders).map(([name, n]) => (
            <GroupItem
              key={`render-${name}`}
              title={name}
              value={t('perf.renderValue', { count: n, mean: report.renderMs[name]?.mean ?? 0, worst: report.renderMs[name]?.worst ?? 0 })}
            />
          ))}
        {report &&
          Object.entries(report.why).map(([name, causes]) => (
            <GroupItem
              key={`why-${name}`}
              title={`${name} · ${t('perf.why')}`}
              value={Object.entries(causes)
                .slice(0, 3)
                .map(([cause, n]) => `${cause} ${n}`)
                .join(' · ')}
            />
          ))}
        {report && !!Object.keys(report.events).length && (
          <GroupItem
            key="events"
            title={t('perf.events')}
            value={Object.entries(report.events)
              .map(([name, n]) => `${name} ${n}`)
              .join(' · ')}
          />
        )}
        {report?.notes.map((n) => (
          <GroupItem key={`note-${n.n}`} title={`${n.tag} · ${n.t} ms`} detail={n.fields} />
        ))}
        {report &&
          numbered(report.picks, SHOWN).map(([n, note]) => (
            <GroupItem key={`pick-${n}`} title={t('perf.pick', { n })} detail={pickLine(note)} />
          ))}
        {report &&
          numbered(report.videos, SHOWN).map(([n, note]) => (
            <GroupItem key={`video-${n}`} title={t('perf.video', { n })} detail={videoLine(note)} />
          ))}
        {report &&
          numbered(report.uploads, SHOWN).map(([n, note]) => (
            <GroupItem key={`upload-${n}`} title={t('perf.upload', { n })} detail={uploadLine(note)} />
          ))}
        {report && (
          <GroupItem
            key="share"
            title={t('perf.share')}
            onPress={() => void Share.share({ message: JSON.stringify(perf.report()) }).catch(() => null)}
          />
        )}
        {report && <GroupItem key="reset" title={t('perf.reset')} onPress={() => perf.reset()} />}
      </Group>
    </>
  );
}
