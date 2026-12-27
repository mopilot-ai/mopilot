// A path a reply writes as inline code or links to, or a prompt as `@path`, once main finds a file or folder there: a link as Claude's app shows one, opening it on a click and offering the path menu on a right-click.

import { openMessageLink, openMessagePath } from '../../session/open';
import { pathCandidate, useMessagePath, type LineSpan, type MessagePath } from '../../lib/messagePaths';
import { linkTarget } from '../../lib/linkTarget';
import { modKey } from '../../lib/platform';
import { peekTarget } from '../../../shared/linkPeek.mjs';
import { useFileMenu } from '../ui/FileMenu';
import { ImagePeek } from './ImagePeek';
import { FileTypeIcon } from '../ui/FileTypeIcon';
import { fileBaseName } from '../../lib/fileIcon';
import type { ReactNode } from 'react';

/** Inline code as a path link when it names something that is there, else plain code. */
export function InlineCodePath({ text, cwd }: { text: string; cwd?: string | null }) {
  const candidate = pathCandidate(text);
  const found = useMessagePath(candidate?.path, cwd);
  if (!candidate || !found) return <code className="inline-code">{text}</code>;
  return (
    <PathLink text={text} path={candidate.path} found={found} span={candidate} cwd={cwd} className="md-path">
      <PathIcon found={found} />
      <code>{text}</code>
    </PathLink>
  );
}

/** The file-type icon a path link starts with (the picker's, the composer chip's). */
function PathIcon({ found }: { found: MessagePath }) {
  return <FileTypeIcon path={found.path} isDir={found.kind !== 'file'} size={14} />;
}

/**
 * An `@path` a prompt names, as the file's icon and name in accent text with a dotted underline (ChatGPT's mention chip);
 * its tooltip is the name. Plain text with its `@` while nothing is found there.
 */
export function FileMentionLink({ token, path, cwd }: { token: string; path: string; cwd?: string | null }) {
  const candidate = pathCandidate(path, true);
  const found = useMessagePath(candidate?.path, cwd);
  if (!candidate || !found) return <>{token}</>;
  return (
    <PathLink
      text={path}
      path={candidate.path}
      found={found}
      span={candidate}
      cwd={cwd}
      className="bubble-file-link"
      title={fileBaseName(found.path)}
    >
      <PathIcon found={found} />
      {fileBaseName(path.replaceAll('\\', '/'))}
    </PathLink>
  );
}

/**
 * A Markdown link: a click opens it as any message link, and one naming a file or folder that is there offers the path
 * menu on a right-click. One element either way, so a lookup's answer keeps the link's DOM (and its words' fade).
 */
export function MessageLink({ href, cwd, children }: { href?: string; cwd?: string | null; children: ReactNode }) {
  const found = useMessagePath(href ? linkTarget(href, cwd, true)?.path : null, cwd);
  const menu = useFileMenu(found?.path ?? '', { kind: found?.kind });
  return (
    <>
      <ImagePeek path={found?.kind === 'file' ? found.path : undefined}>
        <a
          href={href}
          /* a link with a hover card has no tooltip over it */
          title={peekTarget(href) ? undefined : href}
          {...(found && menu.target)}
          onClick={(e) => {
            e.preventDefault();
            if (href) openMessageLink(href, cwd, e, true);
          }}
        >
          {children}
        </a>
      </ImagePeek>
      {found && menu.menu}
    </>
  );
}

function PathLink({
  text,
  path,
  found,
  span,
  cwd,
  className,
  title,
  children,
}: {
  text: string;
  path: string;
  found: MessagePath;
  span: LineSpan;
  cwd?: string | null;
  className: string;
  /** The tooltip; the full path unless a caller says otherwise. */
  title?: string;
  children: ReactNode;
}) {
  const menu = useFileMenu(found.path, { kind: found.kind });
  return (
    <>
      {/* a real link, so Tab reaches it and Enter opens it like a click */}
      <ImagePeek path={found.kind === 'file' ? found.path : undefined}>
        <a
          className={className}
          href={text}
          title={title ?? found.path}
          {...menu.target}
          onClick={(e) => {
            e.preventDefault();
            // asked as written, so the click's answer (gone by now, say) is the one this link shows
            void openMessagePath(path, cwd, { line: span.line, endLine: span.endLine }, modKey(e));
          }}
        >
          {children}
        </a>
      </ImagePeek>
      {menu.menu}
    </>
  );
}
