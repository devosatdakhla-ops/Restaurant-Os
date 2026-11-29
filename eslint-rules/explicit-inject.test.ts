import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';

import explicitInject from './explicit-inject.js';

const ruleTester = new RuleTester({
  languageOptions: { parser: tseslint.parser },
});

describe('ros/explicit-inject', () => {
  it('accepts classes that inject explicitly or do not need injection', () => {
    ruleTester.run('ros/explicit-inject', explicitInject, {
      valid: [
        `class HealthController { constructor(@Inject(HealthService) private readonly health: HealthService) {} }`,
        `class HealthController { constructor(@Inject(TOKEN) private readonly health: HealthService, @Inject(Other) private readonly other: Other) {} }`,
        `class HealthController { constructor(@Optional() @Inject(TOKEN) private readonly health?: HealthService) {} }`,
        `@Injectable() class HealthService { check() { return 'ok'; } }`,
        `class EnvError extends Error { constructor(message: string) { super(message); } }`,
      ],
      invalid: [
        {
          code: `@Controller() class HealthController { constructor(private readonly health: HealthService) {} }`,
          errors: [{ messageId: 'missingInject' }],
        },
        {
          code: `@Controller() class HealthController { constructor(health: HealthService) {} }`,
          errors: [{ messageId: 'missingInject' }],
        },
        {
          code: `@Controller() class HealthController { constructor(@Inject(A) private readonly a: A, private readonly b: B) {} }`,
          errors: [{ messageId: 'missingInject' }],
        },
      ],
    });
  });
});
