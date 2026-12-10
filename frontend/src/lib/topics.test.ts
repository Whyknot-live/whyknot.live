import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import sitesData from '../content/sites.json';
import topicsData from '../content/topics.json';
import { siteMatchesTopic, sitesForTopic, topicForCategory, topicSlugForCategory } from './topics';

const sites = Object.entries(sitesData).map(([slug, data]) => ({ slug, ...data }));
const topics = Object.entries(topicsData).map(([slug, data]) => ({ slug, ...data }));

describe('canonical topics taxonomy', () => {
    it('maps AI category to artificial-intelligence topic and includes Signal Garden', () => {
        const aiTopic = topics.find((t) => t.slug === 'artificial-intelligence');
        assert.ok(aiTopic, 'artificial-intelligence topic should exist');
        const matched = sitesForTopic(sites, aiTopic);
        assert.deepEqual(
            matched.map((s) => s.slug),
            ['signal-garden'],
        );
        assert.equal(topicSlugForCategory('AI', topics), 'artificial-intelligence');
    });

    it('gives every topic in topics.json a non-zero live site count', () => {
        assert.equal(topics.length, 6);
        for (const topic of topics) {
            const matched = sitesForTopic(sites, topic);
            assert.ok(matched.length > 0, `topic ${topic.slug} should have at least one site`);
        }
    });

    it('maps every site in sites.json to an existing canonical topic', () => {
        for (const site of sites) {
            const topic = topicForCategory(site.category, topics);
            assert.ok(topic, `site ${site.slug} (category ${site.category}) should resolve to a topic`);
            assert.equal(siteMatchesTopic(site, topic), true);
        }
    });
});
