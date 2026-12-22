// SmartFile content search — the passage of a text that matches a query.

use crate::search::global::fold::fold;
use serde::{Deserialize, Serialize};

/// Bytes a group of matches may span to be shown together.
const WINDOW: usize = 240;
/// Bytes shown before the first match, and in total.
const BEFORE: usize = 60;
const LENGTH: usize = 260;
const MAX_HITS: usize = 5_000;

/// One word of a query.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Term {
    pub folded: String,
    /// Lowercase, with accents
    pub exact: String,
    /// Still being typed: matches words that start with it.
    pub prefix: bool,
}

/// Letters, digits and accents written as characters of their own.
fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || ('\u{0300}'..='\u{036F}').contains(&c)
}

/// Words of a query, split like the index does. The last one is a prefix
/// unless the query ends with something else than a letter.
pub fn terms(query: &str) -> Vec<Term> {
    let mut out: Vec<Term> = query
        .split(|c| !is_word_char(c))
        .map(|word| Term {
            folded: fold(word),
            exact: word.to_lowercase(),
            prefix: false,
        })
        .filter(|t| !t.folded.is_empty())
        .collect();
    if query.ends_with(is_word_char) {
        if let Some(last) = out.last_mut() {
            last.prefix = true;
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Excerpt {
    pub text: String,
    /// Matches as [start, end) in UTF-16 units, as JavaScript counts
    pub marks: Vec<(u32, u32)>,
    /// The words appear with the accents of the query.
    pub exact: bool,
}

struct Hit {
    /// Position among the words of the text
    word: usize,
    start: usize,
    end: usize,
    term: usize,
    exact: bool,
}

/// How good a group of matches is. Compared field by field: the whole phrase,
/// then most different words, then accents as typed, then closest together.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Score {
    phrase: bool,
    words: u32,
    exact: bool,
    span: std::cmp::Reverse<usize>,
}

fn find_hits(text: &str, terms: &[Term]) -> Vec<Hit> {
    let first: Vec<char> = terms
        .iter()
        .filter_map(|t| t.folded.chars().next())
        .collect();
    let mut hits = Vec::new();
    let mut chars = text.char_indices().peekable();
    let mut word = 0;
    while let Some((start, c)) = chars.next() {
        if !is_word_char(c) {
            continue;
        }
        let mut end = start + c.len_utf8();
        while let Some((i, c)) = chars.next_if(|(_, c)| is_word_char(*c)) {
            end = i + c.len_utf8();
        }
        word += 1;
        // Folding every word would be slow; its first letter rules most out
        let mut buffer = [0; 4];
        let initial = fold(c.encode_utf8(&mut buffer)).chars().next();
        if initial.is_some_and(|i| !first.contains(&i)) {
            continue;
        }
        let found = &text[start..end];
        let folded = fold(found);
        let matching = terms
            .iter()
            .position(|t| folded == t.folded || (t.prefix && folded.starts_with(&t.folded)));
        if let Some(term) = matching {
            let lower = found.to_lowercase();
            let t = &terms[term];
            let exact = lower == t.exact || (t.prefix && lower.starts_with(&t.exact));
            hits.push(Hit {
                word,
                start,
                end,
                term,
                exact,
            });
            if hits.len() == MAX_HITS {
                break;
            }
        }
    }
    hits
}

/// The best passage, or `None` if no word of the query is in the text.
pub fn excerpt(text: &str, terms: &[Term]) -> Option<Excerpt> {
    let hits = find_hits(text, terms);
    // The best group and the match it starts with
    let mut best: Option<(Score, usize)> = None;
    for (i, from) in hits.iter().enumerate() {
        let phrase = (1..terms.len()).all(|k| {
            hits.get(i + k)
                .is_some_and(|h| h.word == from.word + k && terms[h.term].folded == terms[k].folded)
        }) && terms[from.term].folded == terms[0].folded;
        let (mut seen, mut exact, mut span) = (0u64, true, 0);
        let near = hits[i..]
            .iter()
            .take_while(|h| h.end - from.start <= WINDOW);
        for h in near.take(if phrase { terms.len() } else { usize::MAX }) {
            let bit = 1 << (h.term % 64);
            if seen & bit == 0 {
                seen |= bit;
                exact &= h.exact;
                span = h.end - from.start;
            }
        }
        let score = Score {
            phrase,
            words: seen.count_ones(),
            exact,
            span: std::cmp::Reverse(span),
        };
        if best.as_ref().is_none_or(|(b, _)| score > *b) {
            best = Some((score, i));
        }
    }
    let (Score { exact, .. }, i) = best?;

    let boundary = |mut at: usize| {
        while !text.is_char_boundary(at) {
            at += 1;
        }
        at
    };
    let mut start = boundary(hits[i].start.saturating_sub(BEFORE));
    if start > 0 {
        // Begin with a whole word
        start += text[start..hits[i].start]
            .find(char::is_whitespace)
            .unwrap_or(0);
    }
    let mut end = boundary((start + LENGTH).min(text.len())).max(hits[i].end);
    if end < text.len() {
        end = text[hits[i].end..end]
            .rfind(char::is_whitespace)
            .map_or(end, |at| hits[i].end + at);
    }

    let mut out = String::new();
    let mut units = 0u32;
    let mut push = |out: &mut String, c: char| {
        out.push(c);
        units += c.len_utf16() as u32;
        units
    };
    let mut marks: Vec<(u32, u32)> = Vec::new();
    let mut shown = hits[..]
        .iter()
        .filter(|h| h.start >= start && h.end <= end)
        .peekable();
    let mut at = if text[..start].trim().is_empty() {
        0
    } else {
        push(&mut out, '…')
    };
    let mut mark_from = 0;
    for (offset, c) in text[start..end].char_indices() {
        let offset = start + offset;
        if shown.peek().is_some_and(|h| h.start == offset) {
            mark_from = at;
        }
        // Line breaks and tables become single spaces
        if !c.is_whitespace() {
            at = push(&mut out, c);
        } else if !out.is_empty() && !out.ends_with([' ', '…']) {
            at = push(&mut out, ' ');
        }
        if shown.next_if(|h| h.end == offset + c.len_utf8()).is_some() {
            marks.push((mark_from, at));
        }
    }
    let mut out = out.trim_end().to_string();
    if !text[end..].trim().is_empty() {
        out.push('…');
    }
    Some(Excerpt {
        text: out,
        marks,
        exact,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The excerpt with [marks] written into it.
    fn show(text: &str, query: &str) -> Option<(String, bool)> {
        let e = excerpt(text, &terms(query))?;
        let units: Vec<u16> = e.text.encode_utf16().collect();
        let mut out = String::new();
        let mut at = 0;
        for (from, to) in e.marks {
            out += &String::from_utf16(&units[at..from as usize]).unwrap();
            out += &format!(
                "[{}]",
                String::from_utf16(&units[from as usize..to as usize]).unwrap()
            );
            at = to as usize;
        }
        Some((out + &String::from_utf16(&units[at..]).unwrap(), e.exact))
    }

    #[test]
    fn splits_queries_like_the_index() {
        let t = terms("  Hợp-đồng, THUÊ");
        let words: Vec<_> = t
            .iter()
            .map(|t| (t.folded.as_str(), t.exact.as_str(), t.prefix))
            .collect();
        assert_eq!(
            words,
            [
                ("hop", "hợp", false),
                ("dong", "đồng", false),
                ("thue", "thuê", true)
            ]
        );
        assert!(!terms("hop ")[0].prefix);
        assert!(terms(" -!").is_empty());
    }

    #[test]
    fn finds_words_without_accents_and_marks_them() {
        assert_eq!(
            show("Bản hợp đồng này", "hop dong").unwrap(),
            ("Bản [hợp] [đồng] này".into(), false)
        );
        assert_eq!(
            show("Bản Hợp Đồng này", "hợp đồng").unwrap(),
            ("Bản [Hợp] [Đồng] này".into(), true)
        );
        assert_eq!(show("no such words", "hop dong"), None);
        // Accents as separate characters, and a letter outside the basic plane
        assert_eq!(
            show("😀 ho\u{31B}\u{323}p", "hop").unwrap().0,
            "😀 [ho\u{31B}\u{323}p]"
        );
    }

    #[test]
    fn prefers_the_phrase_over_scattered_words() {
        let filler = "chữ khác ".repeat(60);
        let text = format!("đồng hồ và hợp kim {filler} bản hợp đồng thuê {filler} hợp");
        let (shown, _) = show(&text, "hop dong thue").unwrap();
        assert!(shown.contains("bản [hợp] [đồng] [thuê]"), "{shown}");
        assert!(shown.starts_with('…') && shown.ends_with('…'));
        assert!(shown.len() < 400);
    }

    #[test]
    fn prefers_the_accents_that_were_typed() {
        let filler = "chữ khác ".repeat(60);
        let text = format!("con ma {filler} má tôi {filler}");
        let (shown, exact) = show(&text, "má ").unwrap();
        assert!(shown.contains("[má] tôi") && exact, "{shown}");
        assert!(!show("con ma", "má").unwrap().1);
    }

    #[test]
    fn a_word_being_typed_matches_its_beginning() {
        assert_eq!(
            show("Quarterly report", "quart").unwrap().0,
            "[Quarterly] report"
        );
        assert_eq!(show("Quarterly report", "quart "), None);
        assert_eq!(show("Quarterly report", "arter"), None);
    }

    #[test]
    fn white_space_is_collapsed() {
        assert_eq!(show("\n\na\t\tb \n c  d\n", "c ").unwrap().0, "a b [c] d");
        assert_eq!(show("abc", "abc").unwrap().0, "[abc]");
    }

    #[test]
    fn repeated_words_and_odd_input_do_not_panic() {
        assert_eq!(show("ho ho ho", "ho ho").unwrap().0, "[ho] [ho] [ho]");
        let long = "é".repeat(5_000);
        assert!(show(&long, "e").is_some());
        assert!(show(&format!("{long} x {long}"), "x ").is_some());
        assert_eq!(excerpt("abc", &[]), None);
    }
}
