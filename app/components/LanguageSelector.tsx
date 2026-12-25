 'use client';

import { useLanguage } from '../contexts/LanguageContext';

export default function LanguageSelector() {
  const { language, setLanguage, t } = useLanguage();

  return (
    <div style={{ marginBottom: '20px' }}>
      <label style={{ color: '#DBDBDB', marginRight: '10px' }}>
        {t('selectLanguage')}:
      </label>
      <select
        value={language}
        onChange={(e) => setLanguage(e.target.value as 'en' | 'fr' | 'mg')}
        style={{
          padding: '8px 12px',
          borderRadius: '4px',
          backgroundColor: '#2a2a2a',
          color: '#DBDBDB',
          border: '1px solid #444',
          cursor: 'pointer'
        }}
      >
        <option value="en">English</option>
        <option value="fr">Français</option>
        <option value="mg">Malagasy</option>
      </select>
    </div>
  );
}
