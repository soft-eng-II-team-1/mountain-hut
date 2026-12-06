import { normalizeMenu, validateMenu, parseInline, parseMenu } from '../../services/menuFormatter.js';

// Helpers to write the expected trees in a shorter way
const text = (t) => ({ type: 'text', text: t });
const bold = (...content) => ({ type: 'bold', content });
const italic = (...content) => ({ type: 'italic', content });
const br = { type: 'line_break' };
const item = (content, children = []) => ({ content, children });

describe('normalizeMenu', () => {
    it('returns null for a missing or blank menu', () => {
        expect(normalizeMenu(null)).toBeNull();
        expect(normalizeMenu(undefined)).toBeNull();
        expect(normalizeMenu('   \n\t \r\n  ')).toBeNull();
    });

    it('cleans up line endings, tabs, control characters, trailing spaces and blank lines', () => {
        const raw = '\n\n- Starters   \r\n\t- Soup\u0007\r\n\r\n\r\n\r\nDesserts\n\n';

        expect(normalizeMenu(raw)).toBe('- Starters\n  - Soup\n\nDesserts');
    });
});

describe('validateMenu', () => {
    it('returns no errors for a valid menu', () => {
        expect(validateMenu('**Today**\n- Starters\n  - _Soup_\n    - gluten free\n- Mains')).toEqual([]);
    });

    it('rejects an empty menu', () => {
        expect(validateMenu('   \n  ')).toEqual(['The menu cannot be empty']);
    });

    it('accepts 5000 characters and rejects 5001', () => {
        expect(validateMenu('a'.repeat(5000))).toEqual([]);
        expect(validateMenu('a'.repeat(5001))).toEqual(['The menu cannot be longer than 5000 characters']);
    });

    it('rejects lists nested more than 2 levels', () => {
        expect(validateMenu('- a\n  - b\n    - c\n      - d'))
            .toEqual(['Line 4: lists can be nested at most 2 levels deep']);
    });

    it('rejects a sub item without an item of the level above', () => {
        const error = (line) => `Line ${line}: a sub item must follow an item of the level above`;

        expect(validateMenu('  - Soup')).toEqual([error(1)]); // first line
        expect(validateMenu('- Starters\n    - Soup')).toEqual([error(2)]); // skips a level
        expect(validateMenu('- Starters\n\n  - Soup')).toEqual([error(3)]); // after a blank line
        expect(validateMenu('- Starters\nNote\n  - Soup')).toEqual([error(3)]); // after a text line
    });

    it('accepts a sub item after an indented line that continues the item', () => {
        expect(validateMenu('- Starters\n  with bread\n  - Soup')).toEqual([]);
    });
});

describe('parseInline', () => {
    it('parses bold and italic text', () => {
        expect(parseInline('Today **soup** and *salad* or _pie_')).toEqual([
            text('Today '), bold(text('soup')), text(' and '), italic(text('salad')), text(' or '), italic(text('pie')),
        ]);
    });

    it('parses nested bold and italic text', () => {
        expect(parseInline('**bold _and italic_**')).toEqual([bold(text('bold '), italic(text('and italic')))]);
        expect(parseInline('*a **b** c*')).toEqual([italic(text('a '), bold(text('b')), text(' c'))]);
    });

    it('keeps as literal text the markers that are not closed or are next to a space', () => {
        expect(parseInline('**soup')).toEqual([text('**soup')]);
        expect(parseInline('2 * 3 * 4')).toEqual([text('2 * 3 * 4')]);
    });

    it('does not treat "_" inside a word as italic', () => {
        expect(parseInline('snake_case_name')).toEqual([text('snake_case_name')]);
    });

    it('writes the escaped markers literally', () => {
        expect(parseInline('\\*not italic\\* \\_ \\\\')).toEqual([text('*not italic* _ \\')]);
    });
});

describe('parseMenu', () => {
    it('returns an empty list when there is no menu', () => {
        expect(parseMenu(null)).toEqual([]);
    });

    it('parses paragraphs, keeping the line breaks inside them', () => {
        expect(parseMenu('Lunch\nDinner\n\nDrinks')).toEqual([
            { type: 'paragraph', content: [text('Lunch'), br, text('Dinner')] },
            { type: 'paragraph', content: [text('Drinks')] },
        ]);
    });

    it('parses a list with items, sub items and formatting', () => {
        const menu = '- Starters\n  - **Soup**\n    - with bread\n* Mains\n+ Desserts';

        expect(parseMenu(menu)).toEqual([{
            type: 'list',
            items: [
                item([text('Starters')], [item([bold(text('Soup'))], [item([text('with bread')])])]),
                item([text('Mains')]),
                item([text('Desserts')]),
            ],
        }]);
    });

    it('separates paragraphs and lists', () => {
        expect(parseMenu('Today:\n- Soup\nService included')).toEqual([
            { type: 'paragraph', content: [text('Today:')] },
            { type: 'list', items: [item([text('Soup')])] },
            { type: 'paragraph', content: [text('Service included')] },
        ]);
    });

    it('adds an indented line after an item to that item', () => {
        expect(parseMenu('- Soup\n  with bread')).toEqual([
            { type: 'list', items: [item([text('Soup'), br, text('with bread')])] },
        ]);
    });
});
