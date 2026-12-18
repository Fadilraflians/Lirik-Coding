import {interpolate, useCurrentFrame} from 'remotion';

export const HelloWorld = () => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 20], [0.15, 1], {extrapolateRight: 'clamp'});
  const translateY = interpolate(frame, [0, 24], [40, 0], {extrapolateRight: 'clamp'});

  return (
    <div
      style={{
        alignItems: 'center',
        background:
          'radial-gradient(60% 60% at 50% 40%, rgba(232,185,106,0.22), transparent 70%), linear-gradient(135deg, #07090D, #1B2540)',
        color: '#F4EFE6',
        display: 'flex',
        fontFamily: "Consolas, 'Courier New', monospace",
        height: '100%',
        justifyContent: 'center',
        width: '100%',
      }}
    >
      <div style={{opacity, textAlign: 'center', transform: `translateY(${translateY}px)`}}>
        <div style={{fontSize: 112, fontWeight: 700, color: '#E8B96A', textShadow: '0 0 40px rgba(232,185,106,0.45)'}}>
          Hello, Remotion
        </div>
        <div style={{color: '#9C8456', fontSize: 36, marginTop: 24}}>Your video project is ready</div>
      </div>
    </div>
  );
};
