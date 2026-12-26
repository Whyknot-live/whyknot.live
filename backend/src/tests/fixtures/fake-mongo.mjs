// Preloaded into the real server so it starts without a database.
// Everything else in the process is the code that ships.
import { plugin } from 'bun'

plugin({
    name: 'fake-mongo',
    setup(build) {
        build.onLoad({ filter: /utils[\\/]mongo\.ts$/ }, () => ({
            loader: 'ts',
            contents: `
                const rows = {
                    insertOne: async () => ({ insertedId: 'x' }), updateOne: async () => ({}), findOne: async () => null,
                    countDocuments: async () => 0, createIndex: async () => 'x',
                    find: () => rows, sort: () => rows, limit: () => rows, project: () => rows, toArray: async () => [],
                }
                export const connectMongo = async () => {}
                export const closeMongo = async () => {}
                export const checkMongoHealth = async () => true
                export const missingIndexes = () => []
                export const getDb = () => ({ collection: () => rows })
            `,
        }))
    },
})
