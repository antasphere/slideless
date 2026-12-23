import { describe, expect, it } from 'vitest';
import { errorCode, errorStatus, isNotFound, projectRefusalKey } from './errors';

describe('reading a refusal of the projects API', () => {
  it('reads the status and the code off any error that carries them', () => {
    const refused = Object.assign(new Error('Already a member'), { status: 409, code: 'already_member' });
    expect(errorStatus(refused)).toBe(409);
    expect(errorCode(refused)).toBe('already_member');
    expect(isNotFound(refused)).toBe(false);
    expect(isNotFound(Object.assign(new Error('no'), { status: 404 }))).toBe(true);
  });

  it('reads nothing off what is not an API error', () => {
    for (const e of [new Error('network'), null, undefined, 'text', { status: '404', code: 7 }]) {
      expect(errorStatus(e)).toBeNull();
      expect(errorCode(e)).toBeNull();
    }
  });
});

describe('the refusals of a project slug and its team', () => {
  it('reads each code as its own sentence', () => {
    expect(projectRefusalKey('slug_taken')).toBe('projects.refusedSlugTaken');
    expect(projectRefusalKey('slug_restricted')).toBe('projects.refusedSlugRestricted');
    expect(projectRefusalKey('managed_by_hub')).toBe('projects.refusedManagedByHub');
  });

  it("leaves any other code, and none, to the server's words", () => {
    for (const code of ['project_archived', 'not_found', null]) expect(projectRefusalKey(code)).toBeNull();
  });
});
