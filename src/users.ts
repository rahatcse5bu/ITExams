import { Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post } from '@nestjs/common';
import { MongoServerError, ObjectId } from 'mongodb';
import { AdminOnly, newPassword, text } from './auth.js';
import { Db, toId } from './db.js';

@AdminOnly()
@Controller('api/users')
export class UsersController {
  constructor(@Inject(Db) private db: Db) {}

  @Get()
  async list() {
    const users = await this.db.users.find({ role: 'user' }).sort({ name: 1 }).toArray();
    return users.map((u) => ({ id: u._id, name: u.name, login: u.login }));
  }

  @Post()
  async create(@Body() body: Record<string, unknown> = {}) {
    const user = {
      _id: new ObjectId(), name: text(body.name, 'Name', 80), login: text(body.login, 'Login', 80).toLowerCase(),
      passwordHash: await newPassword(body.password), role: 'user' as const,
    };
    await this.db.users.insertOne(user).catch((e) => {
      if (e instanceof MongoServerError && e.code === 11000) throw new ConflictException('That login is already used.');
      throw e;
    });
    return { id: user._id, name: user.name, login: user.login };
  }

  @Post(':id/password') @HttpCode(204)
  async resetPassword(@Param('id') id: string, @Body() body: Record<string, unknown> = {}) {
    const result = await this.db.users.updateOne({ _id: toId(id), role: 'user' }, { $set: { passwordHash: await newPassword(body.password) } });
    if (!result.matchedCount) throw new NotFoundException('User not found.');
  }
}
