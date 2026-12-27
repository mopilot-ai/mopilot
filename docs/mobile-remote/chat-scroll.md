# How the phone's chat scrolls

One owner decides where the list stands. On an iPhone that is the native chat surface (`mobile/modules/mopilot-chat-surface`): `ChatScroll.swift` holds the rules as a pure value, one function per thing that can happen, and `ChatSurfaceView.swift` moves the list in the same frame in which the content, the composer or the keyboard changed. JavaScript only says what happened: a message was sent, go to the end, another chat (`mobile/src/chat/useSurfaceScroll.ts`). It never sets an offset in answer to a layout, because its answer would come frames later and be seen as a jump.

Android and MoMo's page still use the older follow (`mobile/src/remote/useFollowEnd.ts`); `mobile/src/chat/useChatScroll.tsx` gives both the same shape.

## The three places a reader can be

| Mode | The view | Ends when |
|---|---|---|
| end | the last line stays in sight while the reply grows, a line is typed or the keyboard slides | the reader drags, selects words, or goes elsewhere (Find, a quote, the status bar) |
| pinned | a message just sent stands at the top and its reply grows below it; the view does not move | the same, or the message is gone |
| free | the reader's own place: nothing but the reader moves it | the reader comes back to the end, or taps the arrow |

## Rules a change must keep

- **A finger down means nothing moves**, also when it only rests, and also after iOS has taken it over for a selection or a menu. Whether a finger is down is asked of the touches (`UITouch.phase`), never of `isTracking`, which turns false then.
- **What gets shorter never jumps.** UIKit cuts the offset the moment the content or the inset shrinks. The offset goes to its place at once and what is seen eases there from where it was. Under a sent message, and over the blank it left, the place does not change at all: what UIKit cut comes back in the same frame, also when the reply had used up the blank.
- **The page remembers the offset UIKit holds, not the one it asked for.** UIKit keeps an offset at whole device pixels. Compared with the value asked for, that rounding would look like somebody else's move, and a layout in the middle of a glide would drop the place.
- **Rows that join above, or are replaced, move nothing.** In the reader's own place React Native keeps the first visible row. At the end the surface does: it remembers where the rows stood, and when the content changes the list first goes with the first row in sight that is still there, in the same frame; only what is left of the change happened at the end and is followed with a motion. Taken for a change at the end, a page that joins above would throw the text a page back and let it glide down again. A row that is fading is no measure: Reanimated keeps a removed row where it stood until it has faded.
- **A mounted row stays where it is mounted, and the screen is full in every commit** (`mobile/src/remote/useBlockWindow.ts`). When the computer takes the newest rows back, the rows in the pages above stay in their pages: taken into the tail they would be mounted anew and fade in. When what is left does not fill the screen, a page of the rows above it is mounted in the same commit.
- **The app coming back, a swipe back that is given up, a sheet** leave the view as it was.
- **Reduce Motion** takes every glide away; the keyboard keeps the system's own motion.

## A message you send (`mobile/src/chat/useSentPin.ts`)

- No turn runs: it goes to the top at the tap, and its reply grows below it.
- A turn runs: it waits on the computer, under a reply that still grows, so the chat goes to its end and follows it: the message stays in sight. When the computer has sent it (its own row is there) it goes to the top, unless the reader went elsewhere meanwhile. The older follow learns a message's place only at the tap, so there the chat goes on following its end.
- Four bubbles stand for one message in turn: the phone's outbox, the sent copy, the computer's queue and the computer's own row. All four carry one mark (`mobile/src/chat/chatMarks.ts`). A bubble that takes its place without the mark makes the pinned message go missing, and the pin ends.

## Older messages (`mobile/src/remote/useEarlier.ts`)

- They are fetched ahead of the reader and join while the list rests.
- A chat that is read again keeps the older rows it holds, and a page that is on its way, as long as the history is the same one and still begins at the row the page was asked before. A slow line would otherwise ask for the same page for ever.
- A live event the phone cannot follow makes it read the chat again (`mobile/src/presentation/followFeed.ts`): soon at first, and every other second when such events keep coming.

## Checking a change

`tests/phoneChatScroll*.test.ts` compile the Swift rules and play measured sequences through them (they need a Mac with Xcode; elsewhere they are skipped and say so); `tests/phoneSentPin.test.ts` and `tests/phoneEarlier*.test.ts` cover the JavaScript side. A rule about motion is not proven by them alone: record the running app and look at every frame, with a finger resting, with the keyboard, while a long reply streams, and with older rows joining.
