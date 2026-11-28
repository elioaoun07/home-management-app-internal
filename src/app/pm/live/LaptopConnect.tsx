"use client";

import { useEffect, useState, type FormEvent } from "react";
import { pmLaptopUrl } from "@/features/pm-live/laptopUrl";

const deviceAddress = "pm-live-laptop-origin";

function openLaptop(address: string | null, remember: boolean) {
  const laptop = pmLaptopUrl(address ?? undefined, new URLSearchParams(window.location.search));
  if (!laptop) return false;
  if (!laptop.hash && window.location.hash.startsWith("#/")) laptop.hash = window.location.hash;
  if (remember) {
    try {
      localStorage.setItem(deviceAddress, laptop.origin);
    } catch {
      // A private browser can still use the address for this visit.
    }
  }
  window.location.replace(laptop.href);
  return true;
}

export default function LaptopConnect() {
  const [address, setAddress] = useState("");
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    let previous: string | null = null;
    try {
      previous = localStorage.getItem(deviceAddress);
    } catch {
      return;
    }
    if (!previous) return;
    if (new URLSearchParams(window.location.search).get("connect") === "1") {
      setAddress(previous);
    } else {
      openLaptop(previous, false);
    }
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInvalid(!openLaptop(address.trim(), true));
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <label htmlFor="pm-laptop" className="block">Laptop’s Tailscale HTTPS address</label>
      <input id="pm-laptop" className="pm-input w-full" type="url" autoCapitalize="none"
        autoCorrect="off" spellCheck={false} required placeholder="https://laptop.tailnet.ts.net:8443"
        value={address} onChange={(event) => { setAddress(event.target.value); setInvalid(false); }}
        aria-invalid={invalid} aria-describedby={invalid ? "pm-address-error" : undefined} />
      {invalid && <p id="pm-address-error" role="alert">Enter the HTTPS origin ending in .ts.net, including its port.</p>}
      <button className="pm-btn min-h-11" data-variant="primary" type="submit">Connect</button>
    </form>
  );
}
