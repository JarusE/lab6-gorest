import { randomUUID } from 'node:crypto';
import { expect } from 'chai';
import request from 'supertest';

const api = request('https://gorest.co.in');
const usersPath = '/public/v3/users';
const token = process.env.GOREST_TOKEN?.trim();
const json = /^application\/json\b/i;
const problemJson = /^application\/problem\+json\b/i;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function makeUser() {
  return {
    name: 'Lab 6 Test User',
    email: `lab6-${randomUUID()}@example.com`,
    status: 'active'
  };
}

function expectUser(user) {
  expect(user.id).to.match(uuid);
  expect(user.name).to.be.a('string').and.not.be.empty;
  expect(user.email).to.match(/^[^\s@]+@[^\s@]+$/);
  expect(user.status).to.be.oneOf(['active', 'inactive']);
  expect(user.read_only).to.be.a('boolean');
}

function authenticated(method, path = usersPath) {
  return api[method](path)
    .auth(token, { type: 'bearer' })
    .timeout(10000);
}

describe('GoRest /public/v3/users', function () {
  describe('Публічні запити', function () {
    it('GET повертає список користувачів із заданим розміром сторінки', async function () {
      const { body } = await api.get(usersPath)
        .query({ 'page[size]': 2 })
        .timeout(10000)
        .expect(200)
        .expect('Content-Type', json);

      expect(body.data).to.be.an('array').with.lengthOf(2);
      body.data.forEach(expectUser);
      expect(body.meta.has_more).to.equal(true);
      expect(body.meta.next_cursor).to.be.a('string').and.not.be.empty;
    });

    it('GET за ID повертає користувача зі списку', async function () {
      const list = await api.get(usersPath)
        .query({ 'page[size]': 1 })
        .timeout(10000)
        .expect(200);
      expect(list.body.data).to.be.an('array').with.lengthOf(1);
      const [listedUser] = list.body.data;
      expectUser(listedUser);

      const { body } = await api.get(`${usersPath}/${listedUser.id}`)
        .timeout(10000)
        .expect(200)
        .expect('Content-Type', json);

      expectUser(body);
      const { id, name, email, status } = listedUser;
      expect(body).to.include({ id, name, email, status });
    });

    it('GET за відсутнім ID повертає 404', async function () {
      const { body } = await api.get(`${usersPath}/${randomUUID()}`)
        .timeout(10000)
        .expect(404)
        .expect('Content-Type', problemJson);

      expect(body.status).to.equal(404);
    });

    it('POST без токена повертає 401', async function () {
      const { body } = await api.post(usersPath)
        .send(makeUser())
        .timeout(10000)
        .expect(401)
        .expect('Content-Type', problemJson)
        .expect('WWW-Authenticate', /^Bearer\b/i);

      expect(body.status).to.equal(401);
    });
  });

  describe('Запити з токеном', function () {
    let userId;

    before(function () {
      if (!token) {
        this.skip();
      }
    });

    async function createUser(data) {
      const response = await authenticated('post')
        .send(data)
        .expect(201);

      expect(response.body.id).to.match(uuid);
      userId = response.body.id;
      return response;
    }

    afterEach(async function () {
      if (userId) {
        await authenticated('delete', `${usersPath}/${userId}`).expect(204);
        userId = undefined;
      }
    });

    it('POST створює користувача, а GET підтверджує його збереження', async function () {
      const data = makeUser();
      const created = await createUser(data);
      const path = `${usersPath}/${userId}`;

      expect(created.headers['content-type']).to.match(json);
      expect(created.headers.location).to.be.a('string');
      expect(new URL(created.headers.location, 'https://gorest.co.in').pathname).to.equal(path);
      expectUser(created.body);
      expect(created.body).to.include({ ...data, read_only: false });

      const { body } = await authenticated('get', path)
        .expect(200)
        .expect('Content-Type', json);

      expect(body).to.include({ id: userId, ...data });
    });

    it('PATCH змінює ім’я та статус, а GET підтверджує зміни', async function () {
      const data = makeUser();
      await createUser(data);
      const path = `${usersPath}/${userId}`;
      const changes = { name: 'Lab 6 Updated User', status: 'inactive' };
      const expected = { id: userId, email: data.email, ...changes };

      const updated = await authenticated('patch', path)
        .send(changes)
        .expect(200)
        .expect('Content-Type', json);
      expect(updated.body).to.include(expected);

      const stored = await authenticated('get', path)
        .expect(200)
        .expect('Content-Type', json);
      expect(stored.body).to.include(expected);
    });

    it('DELETE повертає 204, а наступний GET повертає 404', async function () {
      await createUser(makeUser());
      const path = `${usersPath}/${userId}`;
      const deleted = await authenticated('delete', path).expect(204);
      userId = undefined;
      expect(deleted.text).to.equal('');

      await authenticated('get', path).expect(404);
    });

    it('POST з некоректним email повертає 422 і помилку поля email', async function () {
      const { body } = await authenticated('post')
        .send({ ...makeUser(), email: 'invalid-email' })
        .expect(422)
        .expect('Content-Type', problemJson);

      expect(body.status).to.equal(422);
      expect(body.code).to.equal('validation_failed');
      expect(body.errors).to.be.an('array');
      expect(body.errors.map((error) => error.pointer)).to.include('/email');
    });
  });
});
