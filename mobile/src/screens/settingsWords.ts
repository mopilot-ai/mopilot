// The one word a computer list shows for a Host ("Online", "Offline"): the first part of the Mac's own line; the rest is on the computer's page.
export const stateWord = (line: string): string => line.split(' · ')[0].trim();
