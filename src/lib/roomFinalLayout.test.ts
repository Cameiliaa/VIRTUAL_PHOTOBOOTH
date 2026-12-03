import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '@/data/templates';
import { buildRoomEditorPhotoGroups } from './roomFinalLayout';

describe('buildRoomEditorPhotoGroups', () => {
  it('groups the same pose from every participant in participant order', () => {
    const groups = buildRoomEditorPhotoGroups(TEMPLATES[0], ['host', 'guest'], {
      host: ['host-1', 'host-2', 'host-3', 'host-4'],
      guest: ['guest-1', 'guest-2', 'guest-3', 'guest-4'],
    });

    expect(groups).toEqual([
      ['host-1', 'guest-1'],
      ['host-2', 'guest-2'],
      ['host-3', 'guest-3'],
      ['host-4', 'guest-4'],
    ]);
  });

  it('keeps one group per template slot and skips missing photos', () => {
    const groups = buildRoomEditorPhotoGroups(TEMPLATES[0], ['host', 'guest'], {
      host: ['host-1', 'host-2'],
      guest: ['guest-1'],
    });

    expect(groups).toEqual([
      ['host-1', 'guest-1'],
      ['host-2'],
      [],
      [],
    ]);
  });
});
