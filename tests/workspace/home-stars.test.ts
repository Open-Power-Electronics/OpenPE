import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { projectStars } from '../../components/home/useExampleList';
import HomeProjectSection from '../../components/home/HomeProjectSection';
import { homeExamples, homeReferences } from '../../lib/home-examples';

const example = { ...homeExamples[0], recentId: 'recent:demo', section: 'examples' as const };
const personal = { id: 'recent:copy', title: 'Copy.kicad_pro', description: 'C:/Copy.kicad_pro' };

const titles = (html: string) => Array.from(html.matchAll(/<h3>(.*?)<\/h3>/g), (match) => match[1]);
const firstPage = (html: string) => html.split('<div class="home-example-list" inert')[0];

test('Recent pages by one row and hides navigation when all projects fit', () => {
  const entries = Array.from({ length: 5 }, (_, i) => ({
    id: 'recent:' + i,
    title: 'Project ' + i,
    description: 'File ' + i,
    pinned: i === 0,
  }));
  const render = (count: number, columns?: number) =>
    renderToStaticMarkup(
      createElement(HomeProjectSection, {
        title: 'Recent',
        entries: entries.slice(0, count),
        columns,
        recent: true,
        active: true,
        revision: 1,
        isStarred: () => false,
        onToggleStar: async () => {},
        onOpen: () => {},
        onRename: () => {},
        onError: () => {},
      }),
    );
  assert.doesNotMatch(render(3), /Next Recent page/);
  const html = render(5);
  assert.match(html, /--home-columns:3/);
  assert.match(html, /Next Recent page/);
  assert.match(html, /1 \/ 2/);
  assert.doesNotMatch(html, /Show all|Load more/);
  assert.deepEqual(titles(firstPage(html)), ['Project 0', 'Project 1', 'Project 2']);
  const custom = render(5, 2);
  assert.match(custom, /--home-columns:2/);
  assert.match(custom, /1 \/ 3/);
  assert.deepEqual(titles(firstPage(custom)), ['Project 0', 'Project 1']);
  assert.doesNotMatch(render(5, 6), /Next Recent page/);
});

test('Home shares stars between discovered examples, pinned shortcuts and native history', () => {
  const stars = projectStars(
    { entries: [personal], examples: [example.id, 'missing'] },
    [example],
    [example],
  );
  assert.deepEqual(
    stars.starred.map((entry) => entry.title),
    ['Copy', example.title],
  );
  assert.equal(stars.isStarred(example.recentId), true);
  assert.equal(stars.starId(example.recentId), example.id);
  assert.equal(stars.isStarred(example.id), true);
  assert.equal(stars.isStarred(personal.id), true);
  const empty = projectStars({ entries: [], examples: [] }, [example], [example]);
  assert.equal(empty.isStarred(example.recentId), false);
  assert.deepEqual(empty.starred, []);
});

test('Examples keeps the original catalog and shows starred projects first without duplicates', () => {
  const [reference] = homeReferences;
  const [first, second, third, fourth] = homeExamples;
  function render(selected: string[], columns?: number) {
    const { starred, isStarred } = projectStars(
      { entries: [personal], examples: selected },
      [...homeExamples, ...homeReferences],
      null,
    );
    return renderToStaticMarkup(
      createElement(HomeProjectSection, {
        title: 'Examples',
        entries: homeExamples,
        additional: homeReferences,
        columns,
        starred,
        recent: false,
        active: true,
        revision: 1,
        isStarred,
        onToggleStar: async () => {},
        onOpen: () => {},
        onRename: () => {},
        onError: () => {},
      }),
    );
  }
  const html = render([reference.id, second.id]);
  assert.match(html, />Examples<\/button>/);
  assert.match(html, /<\/button><button[^>]+home-project-star[^>]+aria-pressed="true"/);
  assert.match(html, /Next Examples page/);
  assert.match(html, /1 \/ 4/);
  assert.doesNotMatch(html, /Show all|Load more|role="combobox"/);
  assert.deepEqual(titles(firstPage(html)), [
    'Copy',
    reference.title,
    second.title,
    first.title,
    third.title,
    fourth.title,
  ]);
  assert.equal(titles(firstPage(render([], 4))).length, 8);
  const all = render([reference.id], 6);
  assert.deepEqual(titles(all), [
    'Copy',
    reference.title,
    ...homeExamples.map((e) => e.title),
    ...homeReferences.slice(1).map((e) => e.title),
  ]);
});
