import { ogSize, siteImage } from "@/lib/og";

export const alt = "Get the stack: shareable links for GitHub stacked pull requests";
export const size = ogSize;
export const contentType = "image/png";

export default function Image() {
  return siteImage();
}
