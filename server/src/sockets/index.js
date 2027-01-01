import { ctx } from '../ctx.js';
import { isUuid } from '../lib/ids.js';
import * as devicesRepo from '../db/repo/devices.js';
import * as driversRepo from '../db/repo/drivers.js';
import { passengerState, driverState } from '../services/session.js';
import { bindClientHandlers } from './clientHandlers.js';
import { bindDriverHandlers } from './driverHandlers.js';

const ROLES = new Set(['passenger', 'driver']);

export function initSockets(io) {
  ctx.io = io;

  io.use((socket, next) => {
    const auth = socket.handshake.auth || {};
    if (!isUuid(auth.deviceId)) return next(new Error('BAD_DEVICE_ID'));
    if (!ROLES.has(auth.role)) return next(new Error('BAD_ROLE'));
    socket.data.deviceId = String(auth.deviceId);
    socket.data.role = auth.role;
    next();
  });

  io.on('connection', (socket) => {
    const { deviceId, role } = socket.data;

    devicesRepo.ensure(deviceId, role, socket.handshake.address);
    socket.join(`device:${deviceId}`);

    if (role === 'driver') {
      const d = driversRepo.byId(deviceId);
      if (d && d.status === 'online') socket.join('role:drivers');
      bindDriverHandlers(socket, deviceId);
    } else {
      bindClientHandlers(socket, deviceId);
    }

    // Восстановление сессии без единого запроса от клиента
    try {
      socket.emit('session:state', role === 'passenger' ? passengerState(deviceId) : driverState(deviceId));
    } catch (e) {
      ctx.log.error(`session:state: ${e.message}`, e);
    }

    socket.on('disconnect', (reason) => {
      devicesRepo.touch(deviceId);
      ctx.log.debug(`disconnect ${deviceId} (${reason})`);
    });
  });
}
