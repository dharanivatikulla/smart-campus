require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { PORT = 5000, MONGO_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!MONGO_URI || !JWT_SECRET) throw new Error('Set MONGO_URI and JWT_SECRET in .env');

const User = mongoose.model('User', new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['student', 'faculty', 'coordinator', 'admin'], default: 'student' },
  branch: String,
  year: Number,
  cgpa: Number,
}));

// One collection for all five modules; "type" tells them apart.
const Post = mongoose.model('Post', new mongoose.Schema({
  type: { type: String, enum: ['announcement', 'event', 'placement', 'lostfound', 'club'], required: true },
  title: { type: String, required: true, maxlength: 150 },
  details: { type: String, required: true, maxlength: 2000 },
  date: String,      // event date or application deadline
  location: String,
  branch: String,    // empty means everyone
  year: Number,
  minCgpa: Number,
  resolved: { type: Boolean, default: false },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true }));

const canCreate = {
  announcement: ['faculty', 'admin'],
  event: ['faculty', 'coordinator', 'admin'],
  placement: ['faculty', 'admin'],
  lostfound: ['student', 'faculty', 'coordinator', 'admin'],
  club: ['coordinator', 'admin'],
};

const app = express();
app.use(express.json());

const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);
const fail = (res, code, error) => res.status(code).json({ error });
const publicUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role });

const auth = wrap(async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    req.user = await User.findById(jwt.verify(token, JWT_SECRET).id);
  } catch { return fail(res, 401, 'Please log in again'); }
  if (!req.user) return fail(res, 401, 'Please log in again');
  next();
});

app.post('/api/register', wrap(async (req, res) => {
  const { name, email, password, branch, year, cgpa } = req.body;
  if (!name || !email || typeof password !== 'string' || password.length < 8)
    return fail(res, 400, 'Name, email and a password of 8+ characters are required');
  if (await User.exists({ email: String(email).toLowerCase() }))
    return fail(res, 409, 'Email already registered');
  // role is never taken from the request, so nobody can sign up as admin
  await User.create({ name, email, branch, year, cgpa, password: await bcrypt.hash(password, 10) });
  res.status(201).json({ message: 'Registered' });
}));

app.post('/api/login', wrap(async (req, res) => {
  const user = await User.findOne({ email: String(req.body.email).toLowerCase() });
  if (!user || !(await bcrypt.compare(String(req.body.password), user.password)))
    return fail(res, 401, 'Wrong email or password');
  const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '8h' });
  res.json({ token, user: publicUser(user) });
}));

app.get('/api/posts/:type', auth, wrap(async (req, res) => {
  const { type } = req.params;
  if (!canCreate[type]) return fail(res, 404, 'Unknown section');
  const u = req.user;
  const filter = { type };
  if (u.role === 'student' && ['announcement', 'event', 'placement'].includes(type)) {
    filter.$and = [
      { branch: { $in: [null, '', u.branch] } },
      { year: { $in: [null, 0, u.year] } },
      { $or: [{ minCgpa: null }, { minCgpa: { $lte: u.cgpa || 0 } }] },
    ];
  }
  const posts = await Post.find(filter).sort('-createdAt').limit(100).populate('owner', 'name').lean();
  res.json(posts.map(({ members = [], ...p }) => ({
    ...p,
    memberCount: members.length,
    joined: members.some(id => String(id) === u.id),
    mine: String(p.owner?._id) === u.id || u.role === 'admin',
  })));
}));

app.post('/api/posts/:type', auth, wrap(async (req, res) => {
  const { type } = req.params;
  if (!canCreate[type]?.includes(req.user.role)) return fail(res, 403, 'Your role cannot post here');
  const { title, details, date, location, branch, year, minCgpa } = req.body;
  const post = await Post.create({ type, title, details, date, location, branch, year, minCgpa, owner: req.user.id });
  res.status(201).json({ id: post.id });
}));

// join a club or register for an event
app.post('/api/posts/:id/join', auth, wrap(async (req, res) => {
  const post = await Post.findOneAndUpdate(
    { _id: req.params.id, type: { $in: ['club', 'event'] } },
    { $addToSet: { members: req.user._id } });
  if (!post) return fail(res, 404, 'Not found');
  res.json({ message: 'Joined' });
}));

// owner or admin: mark a lost item as found, or delete any post
const ownPost = wrap(async (req, res, next) => {
  req.post = await Post.findById(req.params.id);
  if (!req.post) return fail(res, 404, 'Not found');
  if (req.user.role !== 'admin' && String(req.post.owner) !== req.user.id) return fail(res, 403, 'Not allowed');
  next();
});
app.patch('/api/posts/:id/resolve', auth, ownPost, wrap(async (req, res) => {
  req.post.resolved = true;
  await req.post.save();
  res.json({ message: 'Resolved' });
}));
app.delete('/api/posts/:id', auth, ownPost, wrap(async (req, res) => {
  await req.post.deleteOne();
  res.json({ message: 'Deleted' });
}));

app.patch('/api/users/role', auth, wrap(async (req, res) => {
  if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
  const user = await User.findOneAndUpdate(
    { email: String(req.body.email).toLowerCase() },
    { role: req.body.role }, { runValidators: true });
  if (!user) return fail(res, 404, 'User not found');
  res.json({ message: 'Role updated' });
}));

app.use((err, req, res, next) => {
  if (['ValidationError', 'CastError'].includes(err.name)) return fail(res, 400, err.message);
  console.error(err);
  fail(res, 500, 'Server error');
});

(async () => {
  await mongoose.connect(MONGO_URI);
  if (ADMIN_EMAIL && ADMIN_PASSWORD && !(await User.exists({ email: ADMIN_EMAIL.toLowerCase() }))) {
    await User.create({ name: 'Admin', email: ADMIN_EMAIL, role: 'admin', password: await bcrypt.hash(ADMIN_PASSWORD, 10) });
  }
  app.listen(PORT, () => console.log(`API running on port ${PORT}`));
})();
