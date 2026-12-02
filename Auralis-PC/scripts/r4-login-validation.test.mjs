import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  normalizeFieldErrors,
  summarizeFieldErrors,
} from '../src/api/problemFieldErrors.ts';
import { createApiProblemError } from '../src/api/httpError.ts';
import { setLocale } from '../src/i18n.ts';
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
