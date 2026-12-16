import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'android/**/*', 'node_modules/**/*', 'src/**/*', 'server.ts', '*.config.*']
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
