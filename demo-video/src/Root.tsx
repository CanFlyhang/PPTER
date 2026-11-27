import type { FC } from "react";
import { Composition } from "remotion";
import {
  DEMO_DURATION,
  DEMO_FPS,
  DEMO_HEIGHT,
  DEMO_WIDTH,
  PpterDemo,
} from "./PpterDemo";

/** 注册 PPTER 产品演示动画的正式合成。 */
export const RemotionRoot: FC = () => {
  return (
    <Composition
      id="PpterProductDemo"
      component={PpterDemo}
      durationInFrames={DEMO_DURATION}
      fps={DEMO_FPS}
      width={DEMO_WIDTH}
      height={DEMO_HEIGHT}
    />
  );
};
