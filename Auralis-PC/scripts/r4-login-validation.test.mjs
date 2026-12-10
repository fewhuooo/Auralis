import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parse } from '@vue/compiler-sfc';
import { computed, effectScope, ref, watch } from 'vue';
import {
  normalizeFieldErrors,
  summarizeFieldErrors,
} from '../src/api/problemFieldErrors.ts';
import { createApiProblemError, ApiProblemError } from '../src/api/httpError.ts';
import { setLocale, t } from '../src/i18n.ts';
import { resolveLoginReturnPath } from '../src/auth/authGuard.ts';
import { validateNewPassword } from '../src/utils/passwordPolicy.ts';
import { formatLoginProblem } from '../src/views/Login/loginProblemPresentation.ts';

const loginSource = readFileSync(
  fileURLToPath(new URL('../src/views/Login/index.vue', import.meta.url)),
  'utf8',
);

test('login maps RFC Problem Details fieldErrors instead of the removed errors shape', () => {
  assert.match(loginSource, /normalizeFieldErrors\(problem\.fieldErrors\)/);
  assert.match(loginSource, /summarizeFieldErrors\(problem\.fieldErrors\)/);
  assert.doesNotMatch(loginSource, /problem\.errors/);
});

test('normalizes server field errors for form controls', () => {
  assert.deepEqual(
    normalizeFieldErrors([
      { field: ' username ', message: 'required' },
      { field: 'username', message: 'required' },
      { field: 'password', message: 'too short' },
      { field: '', message: 'ignored' },
      { field: 'displayName', message: '' },
      null,
    ]),
    {
      username: ['required'],
      password: ['too short'],
    },
  );
  assert.deepEqual(normalizeFieldErrors(undefined), {});
});

test('summarizes RFC fieldErrors so generic validation details do not hide the actionable message', () => {
  assert.equal(
    summarizeFieldErrors([
      { field: 'username', message: '用户名不能为空' },
      { field: 'password', message: '密码长度不足' },
    ]),
    '用户名不能为空；密码长度不足',
  );
  assert.equal(summarizeFieldErrors([]), '');
});

test('keeps fieldErrors when the HTTP boundary creates the login problem', () => {
  const error = createApiProblemError({
    response: {
      status: 400,
      data: {
        title: 'Bad Request',
        status: 400,
        detail: 'Request validation failed',
        fieldErrors: [{ field: 'username', message: '用户名不能为空' }],
      },
    },
  });

  assert.equal(error.problem.detail, 'Request validation failed');
  assert.deepEqual(error.problem.fieldErrors, [{ field: 'username', message: '用户名不能为空' }]);
  assert.equal(summarizeFieldErrors(error.problem.fieldErrors), '用户名不能为空');
});

test('localizes known backend auth problem details and preserves custom field errors across locales', () => {
  try {
    setLocale('zh-CN');

    const badCredentials = formatLoginProblem({
      title: 'Unauthorized',
      status: 401,
      code: 'UNAUTHENTICATED',
      detail: 'Invalid credentials',
    }, {}, '');
    assert.deepEqual(badCredentials.fieldErrors, {});
    assert.equal(badCredentials.actionError, '用户名/邮箱或密码不正确。');

    const badEmailCodeProblem = {
      title: 'Bad Request',
      status: 400,
      code: 'VALIDATION_FAILED',
      detail: 'The email verification code is invalid or expired',
      fieldErrors: [{ field: 'emailCode', message: 'The email verification code is invalid or expired' }],
    };
    const badEmailCode = formatLoginProblem(
      badEmailCodeProblem,
      normalizeFieldErrors(badEmailCodeProblem.fieldErrors),
      summarizeFieldErrors(badEmailCodeProblem.fieldErrors),
    );
    assert.deepEqual(badEmailCode.fieldErrors, { emailCode: ['邮箱验证码无效或已过期。'] });
    assert.equal(badEmailCode.actionError, '邮箱验证码无效或已过期。');

    const duplicateUsername = formatLoginProblem({
      title: 'Conflict',
      status: 409,
      code: 'MUTATION_REJECTED',
      detail: 'Username is already registered',
    }, {}, '');
    assert.equal(duplicateUsername.actionError, '该用户名已被注册。');

    const duplicateAccount = formatLoginProblem({
      title: 'Conflict',
      status: 409,
      code: 'MUTATION_REJECTED',
      detail: 'Username or email is already registered',
    }, {}, '');
    assert.equal(duplicateAccount.actionError, '用户名或邮箱已被注册。');

    const emailUnavailable = formatLoginProblem({
      title: 'Service Unavailable',
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      detail: 'Account email delivery is unavailable',
    }, {}, '');
    assert.equal(emailUnavailable.actionError, '邮箱验证服务暂不可用，请稍后重试。');

    const rateLimited = formatLoginProblem({
      title: 'Too Many Requests',
      status: 429,
      code: 'RATE_LIMITED',
      detail: 'Too many attempts',
    }, {}, '');
    assert.equal(rateLimited.actionError, '操作过于频繁，请稍后再试。');

    const networkError = formatLoginProblem({
      title: 'Request failed',
      status: 0,
      detail: 'Network Error',
    }, {}, '');
    assert.equal(networkError.actionError, '无法连接服务器，请检查网络或服务地址后重试。');

    const customFieldProblem = {
      title: 'Bad Request',
      status: 400,
      code: 'VALIDATION_FAILED',
      detail: 'Request validation failed',
      fieldErrors: [{ field: 'username', message: '自定义提示保留原文' }],
    };
    const customField = formatLoginProblem(
      customFieldProblem,
      normalizeFieldErrors(customFieldProblem.fieldErrors),
      summarizeFieldErrors(customFieldProblem.fieldErrors),
    );
    assert.deepEqual(customField.fieldErrors, { username: ['自定义提示保留原文'] });
    assert.equal(customField.actionError, '自定义提示保留原文');

    setLocale('en');
    assert.equal(
      formatLoginProblem({ title: 'Unauthorized', status: 401, code: 'UNAUTHENTICATED', detail: 'Invalid credentials' }, {}, '').actionError,
      'Incorrect username/email or password.',
    );
    assert.equal(
      formatLoginProblem({ title: 'Request failed', status: 0, detail: 'Network Error' }, {}, '').actionError,
      'Unable to reach the server. Check your connection and try again.',
    );

    setLocale('ja');
    assert.equal(
      formatLoginProblem({ title: 'Too Many Requests', status: 429, code: 'RATE_LIMITED' }, {}, '').actionError,
      'リクエストが多すぎます。しばらくしてからもう一度お試しください。',
    );
    assert.equal(
      formatLoginProblem({ title: 'Service Unavailable', status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Account email delivery is unavailable' }, {}, '').actionError,
      'メール認証サービスは現在利用できません。しばらくしてからもう一度お試しください。',
    );
  } finally {
    setLocale('zh-CN');
  }
});

test('formatLoginProblem localizes multi-error delimiter for both fieldErrors and summarized fallback across locales', () => {
  const multiFieldProblem = {
    title: 'Bad Request',
    status: 400,
    code: 'VALIDATION_FAILED',
    detail: 'Request validation failed',
    fieldErrors: [
      { field: 'username', message: 'Username is required' },
      { field: 'password', message: 'Password must contain uppercase and lowercase letters and a symbol' },
    ],
  };
  const fallbackSummary = summarizeFieldErrors(multiFieldProblem.fieldErrors);

  try {
    setLocale('zh-CN');
    assert.equal(
      formatLoginProblem(multiFieldProblem, normalizeFieldErrors(multiFieldProblem.fieldErrors), fallbackSummary).actionError,
      '请输入用户名或邮箱。；密码至少 8 位，且包含大写字母、小写字母和符号。',
    );
    assert.equal(
      formatLoginProblem(multiFieldProblem, {}, fallbackSummary).actionError,
      '请输入用户名或邮箱。；密码至少 8 位，且包含大写字母、小写字母和符号。',
    );

    setLocale('en');
    assert.equal(
      formatLoginProblem(multiFieldProblem, normalizeFieldErrors(multiFieldProblem.fieldErrors), fallbackSummary).actionError,
      'Enter your username or email.; Password must contain uppercase and lowercase letters and a symbol.',
    );
    assert.equal(
      formatLoginProblem(multiFieldProblem, {}, fallbackSummary).actionError,
      'Enter your username or email.; Password must contain uppercase and lowercase letters and a symbol.',
    );

    setLocale('ja');
    assert.equal(
      formatLoginProblem(multiFieldProblem, normalizeFieldErrors(multiFieldProblem.fieldErrors), fallbackSummary).actionError,
      'ユーザー名またはメールアドレスを入力してください。；パスワードには大文字・小文字・記号を含めてください。',
    );
    assert.equal(
      formatLoginProblem(multiFieldProblem, {}, fallbackSummary).actionError,
      'ユーザー名またはメールアドレスを入力してください。；パスワードには大文字・小文字・記号を含めてください。',
    );
  } finally {
    setLocale('zh-CN');
  }
});

test('Login starts verification cooldown interval on demand and suppresses post-unmount updates', async (testContext) => {
  testContext.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const { descriptor, errors } = parse(loginSource, { filename: 'src/views/Login/index.vue' });
  assert.deepEqual(errors, []);

  const ast = ts.createSourceFile('login.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true);
  const bodyWithoutImports = ast.statements
    .filter((statement) => !ts.isImportDeclaration(statement))
    .map((statement) => statement.getText(ast))
    .join('\n');

  const transpiled = ts.transpileModule(`
    ${bodyWithoutImports}
    return {
      mode, form, resendAt, clock, resendRemaining, busy, loading, sendingCode,
      fieldErrors, actionError, toggleMode, sendCode, handleAction,
    };
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let activeIntervals = 0;
  let totalIntervalsCreated = 0;

  const trackedSetInterval = (fn, delay, ...args) => {
    totalIntervalsCreated += 1;
    activeIntervals += 1;
    return origSetInterval(fn, delay, ...args);
  };
  const trackedClearInterval = (id) => {
    if (id !== undefined) {
      activeIntervals = Math.max(0, activeIntervals - 1);
    }
    return origClearInterval(id);
  };

  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const mockWindow = {
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: mockWindow });

  const createLoginHarness = ({ authApiOverrides = {}, authStoreOverrides = {} } = {}) => {
    const scope = effectScope();
    const mountCallbacks = [];
    const unmountCallbacks = [];
    const messages = { success: [] };
    const navigations = [];

    const authStore = {
      isAuthenticated: false,
      requiresReauthentication: false,
      async login() {},
      async register() {},
      ...authStoreOverrides,
    };
    const authApi = {
      async sendRegistrationEmailCode() {},
      async sendPasswordResetEmailCode() {},
      async resetPassword() {},
      ...authApiOverrides,
    };

    const deps = {
      computed,
      onMounted: (fn) => mountCallbacks.push(fn),
      onUnmounted: (fn) => unmountCallbacks.push(fn),
      ref,
      watch,
      useRouter: () => ({
        push: async (loc) => navigations.push(loc),
        replace: async (loc) => navigations.push(loc),
        resolve: () => ({ matched: [{ meta: { requiresAuth: true } }] }),
      }),
      useRoute: () => ({ query: {} }),
      ElMessage: { success: (msg) => messages.success.push(msg) },
      IconMinus: {}, IconSquare: {}, IconSquares: {}, IconX: {},
      brandLogo: '',
      closeWindow: async () => {},
      isTauriEnvironment: () => false,
      isWindowMaximized: async () => false,
      minimizeWindow: async () => {},
      toggleMaximizeWindow: async () => {},
      t,
      useAuthStore: () => authStore,
      validateNewPassword,
      resolveLoginReturnPath,
      clearReauthenticationNotice: () => {},
      hasReauthenticationNotice: () => false,
      useAuthApi: authApi,
      ApiProblemError,
      normalizeFieldErrors,
      summarizeFieldErrors,
      formatLoginProblem,
      setInterval: trackedSetInterval,
      clearInterval: trackedClearInterval,
    };

    const instance = scope.run(() => new Function(...Object.keys(deps), transpiled)(...Object.values(deps)));
    for (const fn of mountCallbacks) fn();

    return {
      instance,
      messages,
      navigations,
      unmount: () => {
        for (const fn of unmountCallbacks) fn();
        scope.stop();
      },
    };
  };

  try {
    // 1. Mounting in login mode schedules zero intervals; sendCode starts one 1s cooldown interval that stops after 60s.
    const h1 = createLoginHarness();
    assert.equal(h1.instance.mode.value, 'login');
    assert.equal(totalIntervalsCreated, 0);
    assert.equal(activeIntervals, 0);

    h1.instance.toggleMode('register');
    h1.instance.form.value.email = 'user@example.com';
    await h1.instance.sendCode();
    assert.equal(totalIntervalsCreated, 1);
    assert.equal(activeIntervals, 1);
    assert.equal(h1.instance.resendRemaining.value, 60);
    assert.equal(h1.messages.success.length, 1);

    testContext.mock.timers.tick(30_000);
    assert.equal(h1.instance.resendRemaining.value, 30);
    assert.equal(activeIntervals, 1);

    testContext.mock.timers.tick(30_000);
    assert.equal(h1.instance.resendRemaining.value, 0);
    assert.equal(activeIntervals, 0, 'cooldown interval must stop automatically when remaining seconds reach 0');
    h1.unmount();

    // 2. Unmounting while sendCode() or handleAction() is in flight cancels timers and suppresses post-unmount side effects.
    let resolveCodeSend;
    const h2 = createLoginHarness({
      authApiOverrides: {
        sendRegistrationEmailCode: () => new Promise((resolve) => { resolveCodeSend = resolve; }),
      },
    });
    h2.instance.toggleMode('register');
    h2.instance.form.value.email = 'late@example.com';
    const pendingSend = h2.instance.sendCode();
    assert.equal(h2.instance.sendingCode.value, true);
    h2.unmount();
    resolveCodeSend();
    await pendingSend;
    assert.equal(activeIntervals, 0, 'must not start resend timer after unmount');
    assert.equal(h2.messages.success.length, 0, 'must not toast after unmount');
    assert.equal(h2.instance.sendingCode.value, true, 'must not mutate state after unmount');

    let rejectLogin;
    const h3 = createLoginHarness({
      authStoreOverrides: {
        login: () => new Promise((_resolve, reject) => { rejectLogin = reject; }),
      },
    });
    h3.instance.form.value.username = 'alice';
    h3.instance.form.value.password = 'Secret@123';
    const pendingLogin = h3.instance.handleAction();
    assert.equal(h3.instance.loading.value, true);
    h3.unmount();
    rejectLogin(new Error('late login failure'));
    await pendingLogin;
    assert.equal(h3.instance.actionError.value, '', 'must not write actionError after unmount');
    assert.equal(h3.navigations.length, 0);
  } finally {
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
    else delete globalThis.window;
  }
});
