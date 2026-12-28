# Mobile Remote: the phone's connection

How the phone app stays connected to its computers and machines, how a computer keeps its own line to the relay, what a person sees while it is not, and the rules a change here must keep. Tracks #6451.

## The invariant

**A socket is a detail. Losing one never loses a message, ends a page, clears what is on screen or asks the person for anything.**

Three things live for different lengths of time and have one owner each. They used to share one number, so every lost socket ended all of them.

| Lives | What | Owner | Ends only when |
|---|---|---|---|
| longest | the sign-in, the pairs and their encrypted channels | `mobile/src/runtime.ts`, `runtimeChannels.ts` | sign-out, a removed pair, a channel that cannot be read |
| as long as a screen is open | what a screen follows, and a page over a chat | `presentation/follow.ts`, `remote/relinked.ts`, `useOpenPages.ts` | the screen closes, or another computer is chosen |
| shortest | the relay socket, its token, the dial and the questions about it | `link.ts` with the pure `linkReducer.ts` | any network event; no screen knows of it |

## The link

`linkReducer.ts` is a pure function: an event and the time in, a new model and the effects to run out. It holds deadlines, not timers; `link.ts` runs the effects and keeps one timer for the nearest deadline. It knows no relay, no computer and no screen, so the Host lane uses the same module. Every number is in `linkTypes.ts` with its reason. There are three states: `up`, `down` and `idle`. A computer that is asleep or gone is not a state of the link.

Three rules find a dead socket:

1. **The person came back after 10 s or more, or the network changed its type:** close the old socket and dial at once. Nothing is asked first.
2. **A short absence, or silence while something waits for an answer:** ask the relay (`ping`). No answer in time: close and dial at once.
3. **Nothing going on:** ask now and then (10 s, later 30 s), only while the app is in front.

What keeps these rules from cutting a good connection:

- *Slow is not dead.* An answer is given the measured round trip, plus the time the bytes ahead of it need, both ways. The relay announces a large message before it writes it, and every deadline moves by the time those bytes take. No more than 64 kB/s is ever believed of a measured speed, a slower moment counts at once, and what was measured on one network is forgotten on another.
- *Patience grows.* Each question without an answer gives the next one twice the time; each dial that ran out of time gives the next one longer (6, 12, 20 s).
- *The phone has one relay socket at a time*, and dials at most once a second. Waits between dials grow from 0.5 to 5 s with full jitter, and to 10 s in a long outage. A relay that restarts is dialled again spread over 1.5 s. A relay that refuses keeps its own waits (`shared/remote/relayRefusal.mjs`); they last while the link is wanted, so a person who comes back is one dial.
- *An answer to a question ends that question and says nothing else.* A relay that answers while the computer is busy is asked ever more rarely.
- *Only the account service ends a sign-in.* A refusal in its own words does; a page of a proxy or a firewall in its place is one more failed try.
- *The system's "no network" is only its word.* A live socket is asked, not cut, and dials go on every 5 s.
- *A person's act dials at once*: opening a chat, pulling the list, tapping the line, coming back.

In the background the link stays only while something is on its way: one iOS background task (`backgroundHold.ts`), 25 s at most, and one second of rest after the last answer.

## Requests, messages and follows

**A request (`runtimeRequest.ts`) belongs to a computer, not to a socket.** It waits for its computer: 30 s in which that computer is there, 60 s in all, and longer where a person at the computer has to allow it. Opening a chat has 40 s: a computer gives up reading one after 30 s, and its own words arrive. A lost answer is asked for again under the same id. A computer that may have restarted since is asked again only what may run twice (`REPEATABLE`). What was asked for the screen ends when another computer is chosen; a message does not.

**A message (`outbox.ts`) is sent under one id until its computer answers**, so it is never sent twice and never lost. While the computer is away it waits, however long. Three tries without an answer from a computer that is there: the message says it is not confirmed; it settles by itself at the next return. A refusal is the person's to decide. While its words are being changed a waiting message stays (`hold`), and so does all that follows it in its chat, until the change is saved, given up or its page is left. With no computer on screen, a waiting message keeps the phone listening for the computer it is for.

**The files of a waiting message are kept on the phone, sealed (`keptFiles.ts`).** A computer that restarted since they went up does not know them and refuses the message: they are uploaded again and it goes, with no tap.

**Words not sent yet are kept too, sealed (`presentation/keptDrafts.ts`, `platform/draftStore.ts`).** iOS ends an app that is behind whenever it wants the memory: what was typed in a chat is in its composer again at the next start. A sent message leaves this store at once, so it never comes back as a draft, and what is typed or sent while the phone still reads its drafts wins over them. Leaving the account, or removing a computer, takes them along.

**The end of a follow is kept too.** A chat closed while its computer cannot hear it is told at that computer's return, before anything else, or the computer would go on sending what nobody looks at. Opening the chat again drops it.

**Frames the relay has not acknowledged are kept (`shared/remote/phoneRelay.mjs`)** and written again, in order and in a window, on the next socket. A frame nobody waits for any more is not written. Sealing stays in counter order (`runtimeChannels.ts`); a frame is never sealed again.

**A return is told by `relinks`.** It counts each return of the chosen computer and each notice that events were missed. `useReturned` runs at every return, for pages that stay open; `useRelinked` runs only after a gap nobody was told of, for what starts over by itself when the end of an outage is told. The new reading replaces the old content when it is there, never before, and a quiet reading that fails says nothing.

## More than one computer

One socket carries all computers of an account. Choosing another one moves a pointer: no socket closes, and what each computer said of itself is kept. A request names its computer. A computer that comes back gets what waited for it, on screen or not. The last computer asked for is the one chosen, also when the choice before it is still on its way; a tapped notification is such a choice, and so is one for the computer on screen.

## Machines (the Host lane)

A phone reaches its machines over a second relay socket (`remote/hostLane.ts`) on the same link module. It is wanted only while something uses it and goes 30 s after the last use.

- Every session to a machine runs on that one socket. A page that opens or closes a machine never closes another one's session.
- What is known of a machine comes from its last use: one that answered is reachable, one that did not (`unreachable`) is looked at again. There is no second opinion from a poll. While the phone's own lane is down, nothing new is said of a machine.
- The relay says at once when a machine is not connected (`peer_offline`); the phone does not wait for a timeout to know it.
- A message for a machine that is away waits, and goes once at each return (`remote/hostWaiting.ts`), the first one of a new chat like any other. A change of the list is no reason to try. A refusal the Host itself counts as nothing done (`remote/hostRefused.ts`) keeps its reason and can be sent again; any other stays unconfirmed.
- A choice on an approval has its own key: the same choice tried again is the same request, another choice is another one.
- An account the relay refuses is not dialled again by every use, only when the person comes back or signs in.
- The relay gives no receipts on this lane: the encrypted session on it is a byte stream of its own (`shared/host/relaySession.mjs`), and a lost frame ends the session, not the lane.

## The computer's own line

The Mac has one socket to the relay for its phones (`electron/remote/relayClient.cjs`), and the invariant holds for it too: a line that stalls or dies is no news to a phone.

- *Slow is not dead.* After 3 s without a word the Mac asks (`ping`). After 3 s more it opens a second socket beside the first (`relaySpare.cjs`). The first serves until the second speaks; then the second is the line. The relay gives it the first one's place as soon as it accepts it and tells nobody, so a second socket is never broken off because the first one spoke after all: that would look like a computer that vanished. A first one that says nothing is closed 12 to 15 s after its last word.
- *Sent is not received.* A frame is kept until the relay's `ack` (`relayFrames.cjs`: at most 200, or 8 million characters) and goes again on the next connection, first and in order. Without it a turn that ended while the line was dead stayed "working" on the phone until something else happened. Only the phones' pairs do this: a session on the Host lane starts over with each connection. When a frame had to be given up, the Mac tells the phone to read again (`live.missed`); a phone that sees a hole in the counters does so by itself, whichever version its computer runs.
- *Giving a line up is not leaving.* A Mac that opens another one closes the old with `4000`, one that leaves with `1000`. After `4000` the relay tells the phones only when the Mac is not back within 10 s (`relay/src/liveness.mjs`).
- *The sign-in is renewed while there is time.* The Mac sends the relay a new token every 10 minutes; one is good for 15, and the relay closes the line a minute after that. A renewal that got no token is tried again after a minute, not at the next ten.

## What a person sees

`calmStatus.ts` is the only place that decides about connection words, and `connectionView.ts` the only one that gives them to the screens.

- A gap is told after 3 s (1 s when the phone has no network) and a line or a chip once shown stays 1.5 s, so a blip draws nothing. An outage that is not told because it repeats the one before is told once when it lasts 20 s. A relay that restarts closes the phone and the computers together: that is one event and is not told as a computer that left.
- One line says whose side is away, in the same words on every page, and no page changes its height for it. Without its own way to the relay the phone claims nothing about a computer.
- Pages stay open and what is on them stays as it is, at full contrast. What cannot run now is off (terminal keys, Start, approval buttons, the Stop of a running task); what is typed or picked stays. Messages are taken and wait.
- A computer that is there and owes an answer for 8 s is asked for a sign of life; 3 s later the line says that it is not answering. Any word from it ends that.
- The header says "Updating…" when an open chat has waited 3 s for its rows. The look at a chat that shows the computer's last answer, every 8 to 20 s and when the app is in front again (`liveWatch.ts`), does not count: it names that answer (`have`) and nearly always finds nothing new, so on a slow line the header would blink for no reason.
- A chat with nothing to show never waits in silence. After 10 s it says that it takes longer than usual. When its read fails and the computer was there, the page says why at the first failure, with Retry; only a line that was lost is waited out quietly, for three reads. Retry takes the reason away at once, so the tap is seen.
- A read of a chat that nobody answered in its whole time (`unanswered` in `remote/requestError.ts`) is asked again by itself only after 30 s, as long as a computer reads before it gives up: a chat that is too much for a computer must not take all of its time. Under rows on screen it is told at once too, and tried on; why a read failed stays there until one is answered, whatever comes live meanwhile. Retry does not wait.
- A chat that its computer has no memory to read (`tooLarge`: "This chat is too large to read") is never asked for again by itself: each try costs that computer gigabytes and ends the same. The page says it, also over rows on screen, and Retry is the person's; besides that only a gap in the connection makes it read again.
- A chat that is left and opened again while it is still being read is not asked for twice, and its wait does not start over (`presentation/followLine.ts`): the page waits for the answer that is on its way, and the end of the follow that had not left is dropped. Only when something came of the chat meanwhile is it asked for once more after that answer.
- VoiceOver hears an outage and its end once each.

## Changing something here

- A new kind of network trouble is a new event for the three rules, not a new mechanism beside them. No screen, page or client opens, closes or judges a socket.
- A new number goes into `linkTypes.ts` with the reason for it. A new request method is put into `REPEATABLE` only if running it twice changes nothing.
- A new page over a chat closes through `useOpenPages.ts` and reads again through `remote/relinked.ts`.
- What holds this: `tests/phoneLink*.test.ts` (rules on a fake clock and 2,000 random sequences), `tests/mobileStack*.test.ts` (the real app core against a real relay and Mac side, with a faulty path between them) and `tests/phoneHost*.test.ts` (the Host lane). A change to a rule needs a case that failed before.
- The relay's own part (keeping, resending, announcing, presence) is in [the desktop side](../architecture/mobile-remote-desktop.md); a hole in the counters is in [frame gaps](frame-gap.md).
