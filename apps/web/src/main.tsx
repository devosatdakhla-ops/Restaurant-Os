import './styles.css';

import { toLang } from '@ros/shared/locales';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import { DocumentLanguage } from './app/document-language.js';
import { initI18n } from './app/i18n.js';
import { applyDocumentLanguage } from './app/language.js';
import { AppProviders } from './app/providers.js';
import { router } from './app/router.js';

async function bootstrap(): Promise<void> {
  const root = document.getElementById('root');
  if (root === null) {
    throw new Error('The page has no #root element to render into');
  }

  // The language is applied before the first paint, so the page never flips direction.
  const i18n = await initI18n();
  applyDocumentLanguage(toLang(i18n.language));

  createRoot(root).render(
    <StrictMode>
      <AppProviders>
        <DocumentLanguage />
        <RouterProvider router={router} />
      </AppProviders>
    </StrictMode>,
  );
}

void bootstrap();
