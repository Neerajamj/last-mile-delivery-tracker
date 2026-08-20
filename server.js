const http = require('http'),
    fs = require('fs'),
    path = require('path'),
    crypto = require('crypto');

const file = path.join(__dirname, 'delivery-data.json'),
    PORT = process.env.PORT || 3000;

let d = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file))
    : {
        next: 1,
        users: [],
        zones: [],
        rates: [],
        settings: {
            B2B: 35,
            B2C: 50
        },
        agents: [],
        orders: [],
        events: [],
        notifications: [],
        sessions: []
    };

const save = () =>
    fs.writeFileSync(file, JSON.stringify(d, null, 2)),
    nid = () => d.next++;

const hash = (
    p,
    s = crypto.randomBytes(16).toString('hex')
) =>
    s + ':' + crypto.scryptSync(p, s, 64).toString('hex');

const check = (p, x) => {
    let [a, b] = x.split(':');

    return crypto.timingSafeEqual(
        Buffer.from(b, 'hex'),
        crypto.scryptSync(p, a, 64)
    );
};

if (!d.users.some(u => u.email === 'admin@lastmile.local')) {
    d.users.push({
        id: nid(),
        name: 'Platform Admin',
        email: 'admin@lastmile.local',
        password: hash('Admin@123'),
        role: 'admin',
        phone: ''
    });

    save();
}

const user = id =>
    d.users.find(u => u.id === +id);

const pub = u => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role
});

const out = (r, n, x) => {
    r.writeHead(n, {
        'Content-Type': 'application/json'
    });

    r.end(JSON.stringify(x));
};

const read = r =>
    new Promise((yes, no) => {
        let s = '';

        r.on('data', x => s += x);

        r.on('end', () => {
            try {
                yes(s ? JSON.parse(s) : {});
            } catch {
                no(Error('Invalid JSON body'));
            }
        });
    });

function who(req, roles) {
    let t = (req.headers.authorization || '')
        .replace('Bearer ', '');

    let s = d.sessions.find(
        x => x.token === t && x.expires > Date.now()
    );

    let u = s && user(s.userId);

    if (!u)
        throw Object.assign(
            Error('Sign in required'),
            { status: 401 }
        );

    if (roles && !roles.includes(u.role))
        throw Object.assign(
            Error('Insufficient permission'),
            { status: 403 }
        );

    return u;
}

function zone(address) {
    let z = d.zones.find(
        z =>
            z.areas.some(
                a =>
                    String(address)
                        .toLowerCase()
                        .includes(String(a).toLowerCase())
            )
    );

    if (!z)
        throw Error(
            'No zone matches this address. Add its locality or pincode under Admin > Zones.'
        );

    return z;
}

function log(order, status, note, actor) {
    d.events.push({
        id: nid(),
        orderId: order.id,
        status,
        note: note || '',
        actorId: actor,
        createdAt: new Date().toISOString()
    });
}

function notify(order, status) {
    let c = user(order.customerId),
        body = `Hi ${c.name}, your order ${order.trackingNo} is now ${status}.`;

    for (
        let [channel, recipient] of [
            ['email', c.email],
            ['sms', c.phone || '']
        ]
    )
        d.notifications.push({
            id: nid(),
            orderId: order.id,
            channel,
            recipient,
            body,
            status: 'queued',
            createdAt: new Date().toISOString()
        });
}

function quote(x) {
    let a = zone(x.pickup_address),
        b = zone(x.drop_address),
        vol =
            +x.length_cm *
            +x.breadth_cm *
            +x.height_cm /
            5000,
        w = Math.max(
            +x.actual_weight_kg,
            vol
        ),
        r = d.rates.find(
            r =>
                r.from === a.id &&
                r.to === b.id &&
                r.type === x.order_type
        );

    if (!r)
        throw Error(
            `No ${x.order_type} rate card is configured for ${a.name} to ${b.name}.`
        );

    let cod =
        x.payment_type === 'COD'
            ? +d.settings[x.order_type]
            : 0;

    return {
        pickupZoneId: a.id,
        dropZoneId: b.id,
        pickupZone: a.name,
        dropZone: b.name,
        volumetricWeightKg: +vol.toFixed(2),
        billableWeightKg: +w.toFixed(2),
        baseRate: r.base,
        ratePerKg: r.perKg,
        codSurcharge: cod,
        totalCharge: +(
            +r.base +
            w * +r.perKg +
            cod
        ).toFixed(2)
    };
}

function view(o) {
    return {
        ...o,
        customerName: user(o.customerId)?.name,
        agentName: user(o.assignedAgentId)?.name || null,
        pickupZone:
            d.zones.find(
                z => z.id === o.pickupZoneId
            )?.name,
        dropZone:
            d.zones.find(
                z => z.id === o.dropZoneId
            )?.name
    };
}

function assign(o, actor) {
    let a = d.agents
        .filter(a => a.available)
        .sort(
            (x, y) =>
                +(y.zoneId === o.pickupZoneId) -
                +(x.zoneId === o.pickupZoneId)
        )[0];

    if (!a)
        throw Error(
            'No delivery agent is available'
        );

    o.assignedAgentId = a.userId;

    log(
        o,
        'Assigned',
        `Assigned to ${user(a.userId).name}`,
        actor
    );
}

http.createServer(async (req, res) => {
    let url = new URL(req.url, 'http://x'),
        p = url.pathname,
        m = req.method;

    if (
        m === 'GET' &&
        (p === '/' || p === '/index.html')
    ) {
        res.writeHead(200, {
            'Content-Type': 'text/html'
        });

        return res.end(
            fs.readFileSync(
                path.join(
                    __dirname,
                    'public',
                    'index.html'
                )
            )
        );
    }

    try {
        let x = ['POST', 'PUT'].includes(m)
            ? await read(req)
            : {};

        if (
            m === 'POST' &&
            p === '/api/auth/register'
        ) {
            if (!x.name || !x.email || !x.password)
                throw Error(
                    'name, email and password are required'
                );

            if (
                d.users.some(
                    u =>
                        u.email ===
                        x.email.toLowerCase()
                )
            )
                return out(res, 409, {
                    error: 'Email is already registered'
                });

            d.users.push({
                id: nid(),
                name: x.name,
                email: x.email.toLowerCase(),
                password: hash(x.password),
                role: 'customer',
                phone: x.phone || ''
            });

            save();

            return out(res, 201, {
                ok: true
            });
        }

        if (
            m === 'POST' &&
            p === '/api/auth/login'
        ) {
            let u = d.users.find(
                u =>
                    u.email ===
                    String(x.email || '').toLowerCase()
            );

            if (
                !u ||
                !check(
                    x.password || '',
                    u.password
                )
            )
                return out(res, 401, {
                    error: 'Invalid email or password'
                });

            let token =
                crypto.randomBytes(32).toString('hex');

            d.sessions.push({
                token,
                userId: u.id,
                expires: Date.now() + 28800000
            });

            save();

            return out(res, 200, {
                token,
                user: pub(u)
            });
        }

        if (
            m === 'POST' &&
            p === '/api/auth/logout'
        ) {
            let auth = (
                req.headers.authorization || ''
            ).replace('Bearer ', '');

            if (auth) {
                d.sessions =
                    d.sessions.filter(
                        s => s.token !== auth
                    );
            }

            save();

            return out(res, 200, {
                ok: true
            });
        }

        if (
            m === 'GET' &&
            p === '/api/zones'
        ) {
            who(req);

            return out(res, 200, d.zones);
        }

        if (
            m === 'POST' &&
            p === '/api/zones'
        ) {
            who(req, ['admin']);

            let z = {
                id: nid(),
                name: x.name,
                areas: x.areas || []
            };

            d.zones.push(z);
            save();

            return out(res, 201, z);
        }

        if (
            m === 'GET' &&
            p === '/api/rate-cards'
        ) {
            who(req, ['admin']);

            return out(res, 200, d.rates);
        }

        if (
            m === 'POST' &&
            p === '/api/rate-cards'
        ) {
            who(req, ['admin']);

            let old = d.rates.find(
                r =>
                    r.from === +x.from_zone_id &&
                    r.to === +x.to_zone_id &&
                    r.type === x.order_type
            );

            let r = {
                id: old?.id || nid(),
                from: +x.from_zone_id,
                to: +x.to_zone_id,
                type: x.order_type,
                base: +x.base_rate,
                perKg: +x.rate_per_kg
            };

            old
                ? Object.assign(old, r)
                : d.rates.push(r);

            save();

            return out(res, 201, r);
        }

        if (
            m === 'PUT' &&
            p === '/api/settings/cod'
        ) {
            who(req, ['admin']);

            d.settings = {
                B2B: +x.B2B || 0,
                B2C: +x.B2C || 0
            };

            save();

            return out(res, 200, d.settings);
        }

        if (
            m === 'POST' &&
            p === '/api/agents'
        ) {
            who(req, ['admin']);

            if (
                d.users.some(
                    u => u.email === x.email
                )
            )
                throw Error(
                    'Email already registered'
                );

            let u = {
                id: nid(),
                name: x.name,
                email: x.email,
                password: hash(
                    x.password || 'Agent@123'
                ),
                role: 'agent',
                phone: x.phone || ''
            };

            d.users.push(u);

            d.agents.push({
                userId: u.id,
                available: true,
                zoneId: x.current_zone_id || null,
                latitude: x.latitude || null,
                longitude: x.longitude || null
            });

            save();

            return out(res, 201, pub(u));
        }

        if (
            m === 'GET' &&
            p === '/api/agents'
        ) {
            who(req, ['admin']);

            return out(
                res,
                200,
                d.agents.map(
                    a => ({
                        ...a,
                        user: pub(
                            user(a.userId)
                        )
                    })
                )
            );
        }

        if (
            m === 'POST' &&
            p === '/api/orders/quote'
        ) {
            who(req, ['customer', 'admin']);

            return out(
                res,
                200,
                quote(x)
            );
        }

        if (
            m === 'POST' &&
            p === '/api/orders'
        ) {
            let a = who(req, [
                    'customer',
                    'admin'
                ]),
                customerId =
                    a.role === 'admin'
                        ? +x.customer_id
                        : a.id,
                c = user(customerId);

            if (
                !c ||
                c.role !== 'customer'
            )
                throw Error(
                    'A valid customer is required'
                );

            let q = quote(x);

            let o = {
                id: nid(),
                trackingNo:
                    'LMD' +
                    Date.now()
                        .toString()
                        .slice(-8) +
                    Math.floor(
                        Math.random() * 90 + 10
                    ),
                customerId,
                createdBy: a.id,
                pickupAddress:
                    x.pickup_address,
                dropAddress:
                    x.drop_address,
                pickupZoneId:
                    q.pickupZoneId,
                dropZoneId:
                    q.dropZoneId,
                lengthCm:
                    +x.length_cm,
                breadthCm:
                    +x.breadth_cm,
                heightCm:
                    +x.height_cm,
                actualWeightKg:
                    +x.actual_weight_kg,
                billableWeightKg:
                    q.billableWeightKg,
                orderType:
                    x.order_type,
                paymentType:
                    x.payment_type,
                charge:
                    q.totalCharge,
                status: 'Created',
                assignedAgentId: null,
                scheduledDate:
                    x.scheduled_date ||
                    null,
                createdAt:
                    new Date().toISOString()
            };

            d.orders.push(o);

            log(
                o,
                'Created',
                'Order confirmed',
                a.id
            );

            notify(o, 'Created');

            save();

            return out(res, 201, {
                order: view(o),
                quote: q
            });
        }

        if (
            m === 'GET' &&
            p === '/api/orders'
        ) {
            let u = who(req);

            let list = d.orders.filter(
                o =>
                    u.role === 'admin' ||
                    (
                        u.role === 'customer' &&
                        o.customerId === u.id
                    ) ||
                    (
                        u.role === 'agent' &&
                        o.assignedAgentId === u.id
                    )
            );

            if (
                url.searchParams.get('status')
            )
                list = list.filter(
                    o =>
                        o.status ===
                        url.searchParams.get(
                            'status'
                        )
                );

            return out(
                res,
                200,
                list.map(view)
            );
        }

        let match = p.match(
            /^\/api\/orders\/(\d+)(?:\/(assign|status|reschedule))?$/
        );

        if (match) {
            let o = d.orders.find(
                    o => o.id === +match[1]
                ),
                action = match[2];

            if (!o)
                return out(res, 404, {
                    error: 'Order not found'
                });

            if (
                m === 'GET' &&
                !action
            ) {
                let u = who(req);

                if (
                    (
                        u.role === 'customer' &&
                        o.customerId !== u.id
                    ) ||
                    (
                        u.role === 'agent' &&
                        o.assignedAgentId !== u.id
                    )
                )
                    throw Object.assign(
                        Error('Not your order'),
                        { status: 403 }
                    );

                return out(res, 200, {
                    order: view(o),
                    timeline:
                        d.events
                            .filter(
                                e =>
                                    e.orderId ===
                                    o.id
                            )
                            .map(
                                e => ({
                                    ...e,
                                    actor:
                                        user(
                                            e.actorId
                                        )?.name
                                })
                            )
                });
            }

            if (
                m === 'POST' &&
                action === 'assign'
            ) {
                let u = who(req, ['admin']);

                if (x.auto)
                    assign(o, u.id);
                else {
                    let ag = d.agents.find(
                        a =>
                            a.userId ===
                                +x.agent_id &&
                            a.available
                    );

                    if (!ag)
                        throw Error(
                            'Agent unavailable'
                        );

                    o.assignedAgentId =
                        ag.userId;

                    log(
                        o,
                        'Assigned',
                        'Assigned manually',
                        u.id
                    );
                }

                save();

                return out(
                    res,
                    200,
                    view(o)
                );
            }

            if (
                m === 'POST' &&
                action === 'status'
            ) {
                let u = who(req, [
                    'admin',
                    'agent'
                ]);

                if (
                    u.role === 'agent' &&
                    o.assignedAgentId !== u.id
                )
                    throw Object.assign(
                        Error(
                            'This order is not assigned to you'
                        ),
                        { status: 403 }
                    );

                if (
                    ![
                        'Picked Up',
                        'In Transit',
                        'Out for Delivery',
                        'Delivered',
                        'Failed'
                    ].includes(x.status)
                )
                    throw Error(
                        'Invalid status'
                    );

                o.status = x.status;

                o.failureReason =
                    x.status === 'Failed'
                        ? x.note ||
                          'Delivery attempt failed'
                        : '';

                log(
                    o,
                    x.status,
                    x.note,
                    u.id
                );

                notify(
                    o,
                    x.status
                );

                save();

                return out(
                    res,
                    200,
                    view(o)
                );
            }

            if (
                m === 'POST' &&
                action === 'reschedule'
            ) {
                let u = who(req, [
                    'customer',
                    'admin'
                ]);

                if (
                    o.status !== 'Failed'
                )
                    throw Error(
                        'Only failed orders can be rescheduled'
                    );

                if (
                    u.role === 'customer' &&
                    o.customerId !== u.id
                )
                    throw Object.assign(
                        Error(
                            'Not your order'
                        ),
                        { status: 403 }
                    );

                o.scheduledDate =
                    x.scheduled_date;

                o.status = 'Created';
                o.assignedAgentId = null;

                log(
                    o,
                    'Rescheduled',
                    `New delivery date: ${x.scheduled_date}`,
                    u.id
                );

                if (x.auto_assign)
                    assign(o, u.id);

                save();

                return out(
                    res,
                    200,
                    view(o)
                );
            }
        }

        out(res, 404, {
            error: 'Not found'
        });

    } catch (e) {
        out(
            res,
            e.status || 400,
            {
                error:
                    e.message ||
                    'Request failed'
            }
        );
    }
}).listen(
    PORT,
    () =>
        console.log(
            `Last Mile Tracker running at http://localhost:${PORT}`
        )
);