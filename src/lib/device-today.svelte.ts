import { onMount } from "svelte";
import { localToday } from "../shared/dates";

/** Pages render with the server's home-time-zone date; once live, forms switch to the device's own date. */
export function deviceToday(serverToday: string) {
  let today = $state(serverToday);
  onMount(() => {
    today = localToday();
  });
  return {
    get value() {
      return today;
    },
  };
}
