"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { Analytics as VercelAnalytics } from "@vercel/analytics/next";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useAccountEffect } from "wagmi";

import {
  redactUrl,
  trackWalletConnected,
  trackWalletConnectOpened,
} from "@/lib/analytics";

/**
 * Web Analytics, plus wallet connects for the delegation funnel and each
 * time the connect screen is shown, however it was opened.
 */
export function Analytics() {
  const pathname = usePathname();
  const { connectModalOpen } = useConnectModal();
  const wasOpen = useRef(false);
  useEffect(() => {
    if (connectModalOpen && !wasOpen.current) {
      trackWalletConnectOpened(pathname);
    }
    wasOpen.current = connectModalOpen;
    // Only its opening counts, not a page change while it's open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectModalOpen]);
  useAccountEffect({
    onConnect: ({ isReconnected }) => {
      // Reconnects restore a previous session, so they don't count.
      if (!isReconnected) trackWalletConnected(pathname);
    },
  });
  return <VercelAnalytics beforeSend={redactUrl} />;
}
