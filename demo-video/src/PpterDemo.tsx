import { Audio, Video } from "@remotion/media";
import type { CSSProperties, FC, ReactNode } from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import capture from "./capture-events.json";

export const DEMO_WIDTH = 1920;
export const DEMO_HEIGHT = 1080;
export const DEMO_FPS = 30;
export const DEMO_DURATION = 41 * DEMO_FPS;

const FONT_FAMILY = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
const EASE_OUT = Easing.bezier(0.16, 1, 0.3, 1);
const CLAMP = {
  extrapolateLeft: "clamp",
  extrapolateRight: "clamp",
} as const;

/** 取录屏事件在成片中的绝对秒数，录屏段保持 1:1 播放。 */
const eventSeconds = (name: string): number => {
  const event = capture.events.find((item) => item.name === name);
  if (!event) throw new Error(`缺少录屏事件：${name}`);
  return 2 + event.seconds;
};

/** 生成统一的透明度进入与退出曲线。 */
const visibility = (
  frame: number,
  fps: number,
  start: number,
  end: number,
): number =>
  interpolate(
    frame,
    [start * fps, (start + 0.3) * fps, (end - 0.3) * fps, end * fps],
    [0, 1, 1, 0],
    CLAMP,
  );

/** 以统一的品牌标识和字标呈现 PPTER。 */
const BrandLockup: FC<{ color?: string; compact?: boolean }> = ({
  color = "#fafafa",
  compact = false,
}) => {
  const logoSize = compact ? 38 : 48;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: compact ? 12 : 16 }}>
      <Img
        src={staticFile("logo-mark.png")}
        style={{
          width: logoSize,
          height: logoSize,
          objectFit: "contain",
          filter: "drop-shadow(0 6px 16px rgba(0, 0, 0, 0.16))",
        }}
      />
      <div
        style={{
          color,
          fontFamily: FONT_FAMILY,
          fontSize: compact ? 22 : 27,
          fontWeight: 800,
          letterSpacing: 2.4,
        }}
      >
        PPTER
      </div>
    </div>
  );
};

/** 为片头与片尾提供克制的技术网格和柔和环境光。 */
const TechnicalBackdrop: FC = () => (
  <AbsoluteFill style={{ backgroundColor: "#0b0b0d", overflow: "hidden" }}>
    <AbsoluteFill
      style={{
        background:
          "radial-gradient(circle at 77% 38%, rgba(82,82,91,0.22), transparent 34%), radial-gradient(circle at 14% 92%, rgba(63,63,70,0.15), transparent 38%)",
      }}
    />
    <AbsoluteFill
      style={{
        opacity: 0.15,
        backgroundImage:
          "linear-gradient(rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.08) 1px, transparent 1px)",
        backgroundSize: "72px 72px",
        maskImage: "linear-gradient(to bottom, black, transparent 86%)",
      }}
    />
  </AbsoluteFill>
);

/** 用帧驱动的上移淡入统一处理文字与卡片入场。 */
const FadeUp: FC<{
  children: ReactNode;
  delay?: number;
  duration?: number;
  distance?: number;
  style?: CSSProperties;
}> = ({ children, delay = 0, duration = 0.65, distance = 26, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = interpolate(
    frame,
    [delay * fps, (delay + duration) * fps],
    [0, 1],
    { ...CLAMP, easing: EASE_OUT },
  );
  return (
    <div
      style={{
        ...style,
        opacity: progress,
        transform: `translateY(${(1 - progress) * distance}px)`,
      }}
    >
      {children}
    </div>
  );
};

/** 片头在一句话与一页幻灯片之间建立清晰的产品心智。 */
const IntroScene: FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const exit = interpolate(frame, [1.62 * fps, 2 * fps], [0, 1], {
    ...CLAMP,
    easing: Easing.in(Easing.cubic),
  });
  const lineProgress = interpolate(frame, [0.55 * fps, 1.45 * fps], [0, 1], {
    ...CLAMP,
    easing: Easing.bezier(0.45, 0, 0.55, 1),
  });
  return (
    <AbsoluteFill style={{ color: "#fafafa", opacity: 1 - exit }}>
      <TechnicalBackdrop />
      <div style={{ position: "absolute", left: 92, top: 62 }}>
        <BrandLockup />
      </div>
      <div
        style={{
          position: "absolute",
          right: 92,
          top: 78,
          color: "#71717a",
          fontFamily: FONT_FAMILY,
          fontSize: 14,
          letterSpacing: 3.2,
        }}
      >
        PRODUCT WALKTHROUGH / 2026
      </div>
      <div
        style={{
          position: "absolute",
          left: 112,
          top: 254,
          transform: `translateY(${-exit * 24}px)`,
        }}
      >
        <FadeUp delay={0.16}>
          <div
            style={{
              color: "#a1a1aa",
              fontFamily: FONT_FAMILY,
              fontSize: 15,
              fontWeight: 600,
              letterSpacing: 3.5,
              marginBottom: 30,
            }}
          >
            FROM PROMPT TO PRESENTATION
          </div>
        </FadeUp>
        <FadeUp delay={0.28} duration={0.72} distance={38}>
          <div
            style={{
              fontFamily: FONT_FAMILY,
              fontSize: 80,
              fontWeight: 800,
              letterSpacing: -3,
              lineHeight: 1.18,
            }}
          >
            一句话生成，
            <br />
            然后自由地改。
          </div>
        </FadeUp>
        <FadeUp delay={0.54}>
          <div
            style={{
              marginTop: 32,
              color: "#a1a1aa",
              fontFamily: FONT_FAMILY,
              fontSize: 23,
              lineHeight: 1.7,
            }}
          >
            AI 生成网页版 PPT，拖拽、编辑、撤销都能随手完成。
          </div>
        </FadeUp>
      </div>

      <FadeUp
        delay={0.42}
        duration={0.75}
        distance={34}
        style={{ position: "absolute", right: 96, top: 258, width: 600 }}
      >
        <div
          style={{
            position: "relative",
            width: 600,
            height: 338,
            borderRadius: 12,
            border: "1px solid #3f3f46",
            boxShadow: "0 42px 100px rgba(0,0,0,0.42)",
            overflow: "hidden",
            backgroundColor: "#0d1512",
          }}
        >
          <Img
            src={staticFile("capture/result.png")}
            style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 40%" }}
          />
          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(180deg, rgba(6,10,8,0.06) 55%, rgba(6,10,8,0.42) 100%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              right: 20,
              top: 18,
              padding: "6px 12px",
              borderRadius: 999,
              border: "1px solid rgba(247,246,242,0.3)",
              color: "#f7f6f2",
              fontFamily: FONT_FAMILY,
              fontSize: 10,
              letterSpacing: 2,
              backgroundColor: "rgba(8,14,11,0.4)",
            }}
          >
            01 SLIDE
          </div>
        </div>
        <div
          style={{
            margin: "18px 0 0 2px",
            display: "flex",
            alignItems: "center",
            gap: 12,
            color: "#a1a1aa",
            fontFamily: FONT_FAMILY,
            fontSize: 14,
            letterSpacing: 0.6,
          }}
        >
          <span style={{ color: "#f7f6f2", fontWeight: 600 }}>AI 生成 · 18 个原生元素</span>
          <span style={{ width: 1, height: 12, backgroundColor: "#3f3f46" }} />
          <span>可拖拽 · 可编辑 · 可撤销</span>
        </div>
        <div
          style={{
            margin: "22px 0 0 34px",
            padding: "19px 24px",
            border: "1px solid #3f3f46",
            borderRadius: 12,
            backgroundColor: "rgba(24,24,27,0.9)",
            color: "#d4d4d8",
            fontFamily: FONT_FAMILY,
            fontSize: 18,
            lineHeight: 1.65,
            boxShadow: "0 18px 50px rgba(0,0,0,0.28)",
          }}
        >
          <span style={{ color: "#71717a", marginRight: 14 }}>指令</span>
          生成一页高级感智慧农业 PPT…
        </div>
      </FadeUp>

      <div style={{ position: "absolute", left: 112, right: 112, bottom: 78 }}>
        <div style={{ height: 1, backgroundColor: "#27272a", position: "relative" }}>
          <div style={{ height: 1, width: `${lineProgress * 100}%`, backgroundColor: "#a1a1aa" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 24 }}>
          {["01  输入指令", "02  Agent 协作", "03  自由编辑"].map((label, index) => (
            <div
              key={label}
              style={{
                color: lineProgress >= index / 2 ? "#d4d4d8" : "#52525b",
                fontFamily: FONT_FAMILY,
                fontSize: 16,
                letterSpacing: 1.2,
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** 顶部章节条同步讲解当前操作，不遮挡画布主体。 */
const CaptionBar: FC<{
  start: number;
  end: number;
  index: string;
  title: string;
  body: string;
}> = ({ start, end, index, title, body }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const opacity = visibility(frame, fps, start, end);
  const enter = interpolate(frame, [start * fps, (start + 0.42) * fps], [0, 1], {
    ...CLAMP,
    easing: EASE_OUT,
  });
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: 14,
        transform: `translateX(-50%) translateY(${(1 - enter) * -14}px)`,
        display: "flex",
        alignItems: "center",
        gap: 20,
        padding: "14px 28px",
        borderRadius: 12,
        border: "1px solid rgba(255,255,255,0.14)",
        backgroundColor: "rgba(14,14,16,0.92)",
        boxShadow: "0 16px 44px rgba(0,0,0,0.22)",
        backdropFilter: "blur(14px)",
        opacity,
        color: "#fafafa",
        fontFamily: FONT_FAMILY,
        whiteSpace: "nowrap",
      }}
    >
      <span style={{ color: "#71717a", fontSize: 15, fontWeight: 700, letterSpacing: 1 }}>{index}</span>
      <span style={{ width: 1, height: 20, backgroundColor: "#3f3f46" }} />
      <span style={{ fontSize: 19, fontWeight: 700, letterSpacing: -0.2 }}>{title}</span>
      <span style={{ color: "#a1a1aa", fontSize: 15 }}>{body}</span>
    </div>
  );
};

/** 在操作发生的位置附近提示能力，强化拖拽与撤销的产品亮点。 */
const ActionTag: FC<{ start: number; end: number; label: string }> = ({
  start,
  end,
  label,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const opacity = visibility(frame, fps, start, end);
  const scale = interpolate(frame, [start * fps, (start + 0.28) * fps], [0.9, 1], {
    ...CLAMP,
    easing: EASE_OUT,
  });
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: 88,
        transform: `translateX(-50%) scale(${scale})`,
        padding: "10px 20px",
        borderRadius: 999,
        backgroundColor: "#fafafa",
        color: "#18181b",
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        fontWeight: 700,
        letterSpacing: 0.6,
        boxShadow: "0 12px 30px rgba(0,0,0,0.25)",
        opacity,
      }}
    >
      {label}
    </div>
  );
};

/** 真实工作台录屏配合章节字幕与操作提示形成主叙事。 */
const WorkbenchScene: FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const sceneOpacity = interpolate(frame, [0, 0.3 * fps], [0, 1], CLAMP);
  // Sequence 内的帧从 0 开始，需要把成片绝对时间换算为片段内相对时间
  const local = (name: string): number => eventSeconds(name) - 2;
  const dragStart = local("drag-start");
  const editOpen = local("edit-open");
  const undoText = local("undo-text");
  return (
    <AbsoluteFill style={{ backgroundColor: "#0b0b0d", opacity: sceneOpacity, overflow: "hidden" }}>
      <Video
        src={staticFile("capture/workbench.mp4")}
        muted
        objectFit="cover"
        style={{ width: DEMO_WIDTH, height: DEMO_HEIGHT }}
      />
      <CaptionBar
        start={local("input-click") - 0.35}
        end={local("send-click") + 0.25}
        index="01"
        title="描述需求"
        body="一句中文，说清主题、风格与结构"
      />
      <CaptionBar
        start={local("send-click") + 0.35}
        end={local("agent-complete") + 0.7}
        index="02"
        title="多 Agent 协作"
        body="理解、策划、排版、评审、校验"
      />
      <CaptionBar
        start={local("agent-complete") + 1.2}
        end={dragStart - 0.15}
        index="03"
        title="一页成稿"
        body="18 个原生可编辑元素"
      />
      <CaptionBar
        start={dragStart}
        end={editOpen}
        index="04"
        title="自由拖拽"
        body="画布上的每个元素都能随手移动"
      />
      <CaptionBar
        start={editOpen}
        end={undoText}
        index="05"
        title="双击编辑"
        body="文案、颜色、位置全部可改"
      />
      <CaptionBar
        start={undoText}
        end={local("present-click")}
        index="06"
        title="撤销回退"
        body="Ctrl+Z 随时回到上一步"
      />
      <CaptionBar
        start={local("present-click")}
        end={local("recording-end")}
        index="07"
        title="一键演示"
        body="所见即所得，直接开讲"
      />
      <ActionTag start={dragStart + 0.25} end={local("drag-end")} label="拖动元素" />
      <ActionTag start={editOpen + 0.55} end={local("edit-commit")} label="就地编辑" />
      <ActionTag start={undoText + 0.2} end={undoText + 1.4} label="已撤销 · 文案恢复正常" />
      <ActionTag start={local("undo-drag") + 0.2} end={local("undo-drag") + 1.5} label="再退一步 · 位置也复原" />    </AbsoluteFill>
  );
};

/** 用无界面干扰的高清结果图展示最终可编辑幻灯片。 */
const ResultScene: FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const opacity = interpolate(frame, [0, 0.45 * fps], [0, 1], CLAMP);
  const enter = interpolate(frame, [0, 0.9 * fps], [0, 1], {
    ...CLAMP,
    easing: EASE_OUT,
  });
  return (
    <AbsoluteFill style={{ backgroundColor: "#f1f1ef", opacity, color: "#18181b", fontFamily: FONT_FAMILY }}>
      <div style={{ position: "absolute", left: 86, top: 44 }}>
        <BrandLockup color="#18181b" compact />
      </div>
      <div
        style={{
          position: "absolute",
          right: 88,
          top: 52,
          padding: "11px 18px",
          border: "1px solid #d4d4d0",
          borderRadius: 999,
          color: "#52525b",
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: 1.6,
        }}
      >
        AI GENERATED · 18 ELEMENTS
      </div>
      <div style={{ position: "absolute", left: 88, top: 112, fontSize: 37, fontWeight: 750, letterSpacing: -1 }}>
        一页可编辑的发布会级页面。
      </div>
      <div style={{ position: "absolute", right: 90, top: 126, color: "#71717a", fontSize: 16 }}>
        原生元素 · 自由拖拽 · 随时撤销
      </div>
      <div
        style={{
          position: "absolute",
          left: 210,
          top: 178,
          width: 1500,
          height: 843.75,
          opacity: enter,
          transform: `translateY(${(1 - enter) * 24}px) scale(${0.98 + enter * 0.02})`,
          boxShadow: "0 32px 90px rgba(24,24,27,0.24), 0 3px 12px rgba(24,24,27,0.12)",
          borderRadius: 4,
          overflow: "hidden",
          backgroundColor: "#0d1512",
        }}
      >
        <Img
          src={staticFile("capture/result.png")}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </div>
    </AbsoluteFill>
  );
};

/** 片尾收束到品牌主张，并保留三个核心产品能力。 */
const OutroScene: FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const opacity = interpolate(frame, [0, 0.38 * fps], [0, 1], CLAMP);
  return (
    <AbsoluteFill style={{ opacity, color: "#fafafa", fontFamily: FONT_FAMILY }}>
      <TechnicalBackdrop />
      <div style={{ position: "absolute", left: 92, top: 62 }}>
        <BrandLockup />
      </div>
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          paddingBottom: 26,
          textAlign: "center",
        }}
      >
        <FadeUp delay={0.12} duration={0.55}>
          <div style={{ color: "#a1a1aa", fontSize: 14, fontWeight: 600, letterSpacing: 4 }}>PPTER AI PRESENTATION AGENT</div>
        </FadeUp>
        <FadeUp delay={0.2} duration={0.6}>
          <div style={{ marginTop: 28, fontSize: 64, fontWeight: 800, letterSpacing: -2.2 }}>生成只是开始，改到你满意。</div>
        </FadeUp>
        <FadeUp delay={0.34} duration={0.55}>
          <div style={{ marginTop: 30, display: "flex", gap: 14 }}>
            {["AI 生成", "自由拖拽", "就地编辑 · 撤销回退"].map((item) => (
              <div
                key={item}
                style={{
                  padding: "12px 22px",
                  border: "1px solid #3f3f46",
                  borderRadius: 999,
                  color: "#c4c4cc",
                  backgroundColor: "rgba(24,24,27,0.64)",
                  fontSize: 16,
                }}
              >
                {item}
              </div>
            ))}
          </div>
        </FadeUp>
      </div>
      <div style={{ position: "absolute", left: 92, bottom: 58, color: "#52525b", fontSize: 13, letterSpacing: 2 }}>FROM PROMPT TO PRESENTATION</div>
      <div style={{ position: "absolute", right: 92, bottom: 58, color: "#52525b", fontSize: 13, letterSpacing: 2 }}>PPTER / 2026</div>
    </AbsoluteFill>
  );
};

/** 组合四十秒产品演示的音画时间线。 */
export const PpterDemo: FC = () => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#0b0b0d" }}>
      <Audio src={staticFile("audio/product-demo.wav")} />
      <Sequence durationInFrames={2 * DEMO_FPS} premountFor={DEMO_FPS}>
        <IntroScene />
      </Sequence>
      <Sequence from={2 * DEMO_FPS} durationInFrames={930} premountFor={DEMO_FPS}>
        <WorkbenchScene />
      </Sequence>
      <Sequence from={960} durationInFrames={168} premountFor={DEMO_FPS}>
        <ResultScene />
      </Sequence>
      <Sequence from={1110} durationInFrames={120} premountFor={DEMO_FPS}>
        <OutroScene />
      </Sequence>
    </AbsoluteFill>
  );
};
