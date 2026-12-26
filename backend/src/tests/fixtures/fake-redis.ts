import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'

/** Enough of Redis (RESP2) for the rate limiter. `hang` takes connections and stops answering. */
export class FakeRedis {
    port = 0
    hang = false
    connections = 0
    readonly counts = new Map<string, number>()
    private server: Server | null = null
    private sockets = new Set<Socket>()

    async start(port = 0): Promise<this> {
        this.server = createServer((socket) => this.serve(socket))
        await new Promise<void>((ok, no) => this.server!.once('error', no).listen(port, '127.0.0.1', ok))
        this.port = (this.server.address() as AddressInfo).port
        return this
    }

    async stop(): Promise<void> {
        const closed = new Promise<void>((ok) => (this.server ? this.server.close(() => ok()) : ok()))
        for (const socket of this.sockets) socket.destroy()
        await closed
        this.server = null
    }

    private serve(socket: Socket) {
        this.connections++
        this.sockets.add(socket)
        socket.on('close', () => this.sockets.delete(socket))
        socket.on('error', () => undefined)
        let buffer = ''
        let queue: string[] | null = null
        socket.on('data', (chunk) => {
            if (this.hang) return
            buffer += chunk.toString('latin1')
            for (;;) {
                const head = /^\*(\d+)\r\n/.exec(buffer)
                if (!head) return
                let at = head[0].length
                const args: string[] = []
                for (let i = 0; i < Number(head[1]); i++) {
                    const size = /^\$(\d+)\r\n/.exec(buffer.slice(at))
                    if (!size) return
                    const from = at + size[0].length
                    at = from + Number(size[1]) + 2
                    if (buffer.length < at) return
                    args.push(buffer.slice(from, at - 2))
                }
                buffer = buffer.slice(at)
                const name = args[0].toUpperCase()
                if (name === 'MULTI') { queue = []; socket.write('+OK\r\n') }
                else if (name === 'EXEC') { socket.write(`*${queue!.length}\r\n${queue!.join('')}`); queue = null }
                else if (queue) { queue.push(this.answer(name, args)); socket.write('+QUEUED\r\n') }
                else socket.write(this.answer(name, args))
            }
        })
    }

    private answer(name: string, args: string[]): string {
        if (name === 'INCR') {
            const next = (this.counts.get(args[1]) ?? 0) + 1
            this.counts.set(args[1], next)
            return `:${next}\r\n`
        }
        if (name === 'TTL') return ':60\r\n'
        if (name === 'EXPIRE') return ':1\r\n'
        if (name === 'PING') return '+PONG\r\n'
        return '+OK\r\n'
    }
}
