import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEditorProjectSnapshot } from '../../www/src/core/editor-project-snapshot.mjs';
import { validateProject } from '../../www/src/core/project-model.mjs';

test('legacy editor snapshot preserves trim, video metadata, effects and text settings', () => {
  const project = buildEditorProjectSnapshot({
    projectId: 'snapshot-test',
    name: 'My cut',
    aspect: '16:9',
    duration: 12,
    trimStart: 2.01,
    trimEnd: 9.99,
    media: { name: 'source.mp4', type: 'video/mp4', size: 2048, lastModified: 100 },
    text: 'Hello Vanguard',
    fontSize: 42,
    textColor: '#ffcc00',
    textPosition: 'bottom',
    textShadow: false,
    filter: 'warm',
    brightness: 110,
    contrast: 105,
    saturation: 90,
  });

  assert.equal(validateProject(project).valid, true);
  assert.deepEqual(project.settings.frameRate, { numerator: 30, denominator: 1 });
  assert.equal(project.settings.width, 1920);
  assert.equal(project.media[0].source.needsRelink, true);
  assert.equal(project.sequences[0].tracks[0].clips[0].sourceInFrame, 60);
  assert.equal(project.sequences[0].tracks[0].clips[0].sourceOutFrame, 300);
  assert.equal(project.sequences[0].tracks[0].clips[0].effects[0].filter, 'warm');
  assert.equal(project.sequences[0].tracks[2].clips[0].content, 'Hello Vanguard');
  assert.equal(project.sequences[0].tracks[2].clips[0].style.position, 'bottom');
});

test('legacy editor snapshot does not invent media when no source file is selected', () => {
  const project = buildEditorProjectSnapshot({ projectId: 'empty-snapshot', duration: 0 });
  assert.equal(validateProject(project).valid, true);
  assert.equal(project.media.length, 0);
  assert.equal(project.sequences[0].tracks.every(track => track.clips.length === 0), true);
});

test('legacy editor snapshot handles muted source audio and zero-length trim safely', () => {
  const project = buildEditorProjectSnapshot({
    projectId: 'muted-snapshot',
    duration: 3,
    trimStart: 2,
    trimEnd: 2,
    media: { name: 'silent.mp4', type: 'video/mp4', size: 1 },
    muted: true,
  });
  assert.equal(project.sequences[0].tracks[0].clips.length, 0);
  assert.equal(project.sequences[0].tracks[1].clips.length, 0);
});


test('legacy editor snapshot records a user-confirmed media relink', () => {
  const project = buildEditorProjectSnapshot({
    projectId: 'relinked-snapshot',
    duration: 4,
    media: { name: 'replacement.mp4', type: 'video/mp4', size: 4096, needsRelink: false },
  });
  assert.equal(project.media[0].source.needsRelink, false);
});


test('legacy editor snapshot persists a SHA-256 media identity', () => {
  const digest = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
  const project = buildEditorProjectSnapshot({
    projectId: 'hashed-media-snapshot',
    duration: 4,
    media: { name: 'source.mp4', type: 'video/mp4', size: 5, sha256: digest, needsRelink: false },
  });
  assert.equal(project.media[0].source.sha256, digest);
  assert.equal(project.media[0].source.needsRelink, false);
});
