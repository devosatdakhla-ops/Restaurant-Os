import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Testing Library registers this cleanup itself only when test globals are on. They are not.
afterEach(cleanup);
