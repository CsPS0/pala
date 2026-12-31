"use client";

import React, { createContext, useContext, useMemo } from "react";
import type { LatestRelease } from "./githubReleases";

export interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

export interface ReleaseAssetMap {
  windowsZip: string;
  linuxTar: string;
  linuxDeb: string;
  macZip: string;
  extensionZip: string;
}

export interface ReleaseInfo {
  version: string;
  versionClean: string;
  publishedAt: string;
  formattedDate: string;
  releaseUrl: string;
  assets: ReleaseAssetMap;
  rawAssets: GitHubAsset[];
  isLoading: boolean;
}

const GITHUB_REPO = "CsPS0/pala";
export const DEFAULT_FALLBACK_VERSION = "v2.0.0";

/**
 * The version to show visitors, or null: only a numbered release ("v2.0.0")
 * that was actually fetched. A test tag, or the built-in fallback when the
 * GitHub lookup failed, is not shown.
 */
export const shownVersion = (release: { version: string; publishedAt: string }) =>
  release.publishedAt && /^v?\d+\.\d+/.test(release.version) ? release.version : null;

export const DEFAULT_ASSETS: ReleaseAssetMap = {
  windowsZip: `https://github.com/${GITHUB_REPO}/releases/latest/download/pala-windows-x64.zip`,
  linuxTar: `https://github.com/${GITHUB_REPO}/releases/latest/download/pala-linux-x64.tar.gz`,
  linuxDeb: `https://github.com/${GITHUB_REPO}/releases/latest/download/pala_amd64.deb`,
  macZip: `https://github.com/${GITHUB_REPO}/releases/latest/download/pala-macos.zip`,
  extensionZip: `https://github.com/${GITHUB_REPO}/releases/latest/download/pala-extension.zip`,
};

function parseAssetUrls(assets: GitHubAsset[]): ReleaseAssetMap {
  const map: ReleaseAssetMap = { ...DEFAULT_ASSETS };
  if (!assets || !Array.isArray(assets) || assets.length === 0) return map;

  // Match the exact release file names: a release can hold two .deb files, so
  // matching by extension would pick whichever came last.
  for (const key of Object.keys(DEFAULT_ASSETS) as (keyof ReleaseAssetMap)[]) {
    const fileName = DEFAULT_ASSETS[key].split("/").pop();
    const asset = assets.find(a => a.name === fileName);
    if (asset) map[key] = asset.browser_download_url;
  }
  return map;
}

const ReleaseContext = createContext<ReleaseInfo | null>(null);

/**
 * Release data comes from the build (see githubReleases.ts), passed in by the
 * root layout. Nothing is fetched in the browser.
 */
export function ReleaseProvider({ children, release }: { children: React.ReactNode; release: LatestRelease | null }) {
  const version = release?.tag || DEFAULT_FALLBACK_VERSION;
  const publishedAt = release?.publishedAt || "";
  const formattedDate = release?.formattedDate || "";
  const releaseUrl = release?.htmlUrl || `https://github.com/${GITHUB_REPO}/releases/latest`;
  const rawAssets = useMemo(() => release?.assets || [], [release]);
  const assets = useMemo(() => parseAssetUrls(rawAssets), [rawAssets]);
  const isLoading = false;

  const versionClean = version.replace(/^v/, "");

  return (
    <ReleaseContext.Provider
      value={{ version, versionClean, publishedAt, formattedDate, releaseUrl, assets, rawAssets, isLoading }}
    >
      {children}
    </ReleaseContext.Provider>
  );
}

export function useRelease(): ReleaseInfo {
  const ctx = useContext(ReleaseContext);
  if (!ctx) {
    throw new Error("useRelease must be used inside <ReleaseProvider>. Wrap your app in <ReleaseProvider>.");
  }
  return ctx;
}
