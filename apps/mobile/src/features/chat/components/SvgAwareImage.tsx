import { useEffect, useState } from "react";
import { Image, type ImageStyle, type StyleProp } from "react-native";

/** True when the URL points at an SVG file rather than a bitmap the image renderer can decode. */
export function looksLikeSvgUrl(url: string): boolean {
  return /\.svg(?:[?#]|$)/i.test(url) || /[?&](format|fm)=svg\b/i.test(url);
}

type Props = {
  uri: string;
  style?: StyleProp<ImageStyle>;
  accessibilityLabel?: string;
};

/**
 * The design skills draw an SVG, and storage hands it back as application/octet-stream, so an
 * <Image> pointed straight at that URL draws an empty frame. Reading the text and giving the
 * renderer an inline SVG data URI fixes it in the app, with no storage or content-type change.
 */
export function SvgAwareImage({ uri, style, accessibilityLabel }: Props) {
  const [source, setSource] = useState(uri);

  useEffect(() => {
    let active = true;
    setSource(uri);
    if (!looksLikeSvgUrl(uri)) return () => { active = false; };
    void (async () => {
      try {
        const response = await fetch(uri);
        if (!response.ok) return;
        const text = (await response.text()).trim();
        if (!text.includes("<svg")) return;
        if (active) setSource(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`);
      } catch {
        // Keep the plain URL: the worst case is the same empty frame as before.
      }
    })();
    return () => { active = false; };
  }, [uri]);

  return <Image source={{ uri: source }} style={style} resizeMode="contain" accessibilityLabel={accessibilityLabel} />;
}
