import {Composition, Folder} from 'remotion';
import {HelloWorld} from './HelloWorld';
import {LyricVideo} from './engine/LyricVideo';
import {loadProject} from './engine/loadProject';
import PROJECTS from './projects.json'; // ditulis otomatis oleh studio (studio/core.mjs → writeIndex)

// Setiap proyek di public/projects/<id> = satu komposisi (id komposisi = id proyek).
const calculateMetadata = async ({props}) => {
  const data = await loadProject(props.projectId);
  const p = data.project;
  const fps = p.fps || 30;
  return {
    fps,
    width: p.width || 1080,
    height: p.height || 1920,
    durationInFrames: Math.max(1, Math.round((p.end - p.start) * fps)),
    props: {...props, data},
  };
};

export const RemotionRoot = () => (
  <>
    <Folder name="Video-Lirik">
      {PROJECTS.map((p) => (
        <Composition
          key={p.id}
          id={p.id}
          component={LyricVideo}
          width={1080}
          height={1920}
          fps={p.fps}
          durationInFrames={p.durationInFrames}
          defaultProps={{projectId: p.id}}
          calculateMetadata={calculateMetadata}
        />
      ))}
    </Folder>
    {/* Dipakai studio untuk merender proyek dari situs Vercel (--props & --public-dir sementara). */}
    <Composition
      id="CloudRender"
      component={LyricVideo}
      width={1080}
      height={1920}
      fps={30}
      durationInFrames={30}
      defaultProps={{projectId: 'cloud'}}
      calculateMetadata={calculateMetadata}
    />
    <Folder name="Contoh">
      <Composition id="HelloWorld" component={HelloWorld} durationInFrames={150} fps={30} width={1920} height={1080} />
    </Folder>
  </>
);
