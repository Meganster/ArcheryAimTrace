import { BROWSER_TRACE_RATES, rateReadouts } from "../telemetry/rates.js?v=aim-pipeline-170";

export function mountRateStatus({ store, el, getTraceIndex }) {
  store.subscribe(state => {
    const cap = BROWSER_TRACE_RATES[getTraceIndex()];
    el.browserTraceRateValue.textContent = cap ? `Up to ${cap} Hz · local capture limit` : "Off · local capture disabled";
    const values = rateReadouts(state, performance.now());
    el.deviceTraceRateValue.textContent = values.trace;
    el.liveReportedRateValue.textContent = values.stream;
    el.liveReceivedRateValue.textContent = values.received;
  });
}
