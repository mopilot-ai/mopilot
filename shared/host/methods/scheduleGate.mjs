// The wire method that runs a task's "Only run if" command once on a machine, in the task's folder there, for a run the app starts on that machine and for the Test button (host/src/methods/scheduleGate.mjs). A Host that declares the feature also runs the command itself before each scheduled time; an older one does neither, so a task with a command is never sent to it.
import { SCHEDULE_GATE_FEATURE, gateCheckOf } from '../hostSchedules.mjs';

export default () => ({
  features: [SCHEDULE_GATE_FEATURE],
  methods: { 'host.scheduleGateCheck': { access: 'paired', requires: [SCHEDULE_GATE_FEATURE], parse: gateCheckOf } },
});
