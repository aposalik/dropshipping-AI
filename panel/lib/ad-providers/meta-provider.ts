/* MetaAdProvider — thin abstraction over the Meta Ad Library so V2 stages
   don't depend on lib/ad-sources/apify.ts directly.

   Why abstract now? Two reasons.

   1. Adaptive probes need to reason about ESTIMATED cost before committing.
      apify.ts exposes estimateUsd() but the caller has to remember the
      $0.00075/ad math; a provider interface makes that a method.

   2. The spec (Part 42) mandates a provider abstraction so a future move to
      the official Meta Graph API (or a second scraper) is a one-file swap.

   This wrapper is INTENTIONALLY thin. It does not re-implement Apify's
   billing fences (count/limitPerSource/maxItems), does not re-implement
   readDataset, does not swallow ActorHealthError. It composes them.

   Retention: raw dataset items are surfaced verbatim. Normalization to the
   V2 normalized_ads shape lives in the NORMALIZATION stage, not here. */

import {
  startRun, checkRun, readDataset, estimateUsd, USD_PER_AD,
} from '@/lib/ad-sources/apify';
import { buildAdLibraryUrl, type CountryCode, type RawAd, type SearchJob, type JobStatus } from '@/lib/ad-sources/types';

export type QueryType = 'problem' | 'symptom' | 'solution' | 'benefit' | 'emotion';

export interface ProbeRequest {
  query: string;
  country: CountryCode;
  maxAds: number;
}

export interface ProbeResult {
  query: string;
  country: CountryCode;
  ads: RawAd[];
  datasetId: string;
  costUsd: number;
}

export interface MetaAdProvider {
  readonly name: string;
  readonly unitCostUsd: number;

  estimateCost(adCount: number): number;
  buildLibraryUrl(query: string, country: string): string;

  /* startProbe kicks off a run; pollProbe checks it; readProbe drains the
     dataset. Three-step so the caller can weave in Vercel's 55s cap
     (start-and-return in one request, poll from the client). */
  startProbe(req: ProbeRequest): Promise<SearchJob>;
  pollProbe(jobId: string): Promise<JobStatus>;
  readProbe(datasetId: string, limit: number): Promise<RawAd[]>;

  /* Convenience for single-shot in-process use (nightly cron, tests).
     Wraps start/poll/read with a wall-clock deadline. Returns null on
     failure rather than throwing — callers pick the recovery. */
  runProbeSync(req: ProbeRequest, deadlineMs: number): Promise<ProbeResult | null>;

  /* Resume an EXISTING Apify run — poll until done or deadline, then
     read the dataset. Used when a prior tick started the run but didn't
     get to read it before its wall-clock deadline. Returns null if the
     run failed OR we hit the deadline (caller retries next tick). */
  resumeProbe(
    jobId: string, datasetId: string, maxAds: number, deadlineMs: number, req: ProbeRequest,
  ): Promise<ProbeResult | null>;
}

/* Apify implementation. Country is passed through into the ad-library URL
   because Apify itself doesn't take a country param — the country is
   encoded in the URL you feed the actor. */

class ApifyMetaProvider implements MetaAdProvider {
  readonly name = 'apify';
  readonly unitCostUsd = USD_PER_AD;

  estimateCost(adCount: number): number {
    return estimateUsd(adCount);
  }

  buildLibraryUrl(query: string, country: string): string {
    return buildAdLibraryUrl(query, country);
  }

  async startProbe(req: ProbeRequest): Promise<SearchJob> {
    const url = buildAdLibraryUrl(req.query, req.country);
    return startRun([url], req.maxAds);
  }

  pollProbe(jobId: string): Promise<JobStatus> {
    return checkRun(jobId);
  }

  readProbe(datasetId: string, limit: number): Promise<RawAd[]> {
    return readDataset(datasetId, limit);
  }

  async runProbeSync(req: ProbeRequest, deadlineMs: number): Promise<ProbeResult | null> {
    const deadline = Date.now() + deadlineMs;
    let job: SearchJob;
    try {
      job = await this.startProbe(req);
    } catch {
      return null;
    }
    return this.pollAndRead(job.jobId, job.datasetId, req, deadline);
  }

  async resumeProbe(
    jobId: string, datasetId: string, maxAds: number, deadlineMs: number, req: ProbeRequest,
  ): Promise<ProbeResult | null> {
    return this.pollAndRead(jobId, datasetId, { ...req, maxAds }, Date.now() + deadlineMs);
  }

  private async pollAndRead(
    jobId: string, fallbackDatasetId: string, req: ProbeRequest, deadline: number,
  ): Promise<ProbeResult | null> {
    /* Poll every 5s until either the run completes or the deadline lapses.
       A time-out returns null so the caller can mark the query "pending"
       and try again on a later tick, rather than blocking the request. */
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 5000));
      const status = await this.pollProbe(jobId);
      if (status.failed) return null;
      if (status.done) {
        try {
          const ads = await this.readProbe(status.datasetId || fallbackDatasetId, req.maxAds);
          return {
            query: req.query,
            country: req.country,
            ads,
            datasetId: status.datasetId || fallbackDatasetId,
            costUsd: this.estimateCost(ads.length),
          };
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}

/* Singleton — the panel only has one ad-library provider today, and callers
   should reach for it by name so a swap is a single-line change. */
export const metaProvider: MetaAdProvider = new ApifyMetaProvider();

/* Factory for tests / future providers. Passing 'apify' returns the
   default; unknown names throw — no silent fallback to a different bill. */
export function getMetaProvider(name: string): MetaAdProvider {
  switch (name) {
    case 'apify': return metaProvider;
    default: throw new Error(`Unknown MetaAdProvider: ${name}`);
  }
}
