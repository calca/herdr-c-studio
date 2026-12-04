import { View, div } from "gpui-kit";
import { shared, setShared, props } from "herdr";
import { canLead } from "./lease.js";

const LEASE = "c-studio-factory.lease";

export default class StudioFactory extends View {
  init(_props, cx) {
    this.me = Math.random().toString(36).slice(2);
    this.leading = false;
    if (props()?.overlay) return;
    cx.spawn(async (c) => {
      for (;;) {
        const now = Date.now();
        this.leading = canLead(shared(LEASE), this.me, now);
        if (this.leading) setShared(LEASE, { owner: this.me, at: now });
        await c.sleep(2000);
      }
    });
  }

  render(_cx) {
    return div();
  }
}
