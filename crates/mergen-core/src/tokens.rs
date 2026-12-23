//! A cheap upper estimate of Qwen tokens.
//!
//! UTF-8 bytes overstate Turkish text about three times. The divisors below
//! were fitted against the published Qwen vocabulary, with a margin above the
//! real count. Turkish typed without its own letters needs the most pieces.

/// Two role markers, their line breaks and the empty thinking block.
pub(crate) const TURN_OVERHEAD: usize = 16;

pub fn estimate(text: &str) -> usize {
    let english = english(text);
    let mut total = 0;
    let mut word = String::new();
    for c in text.chars().chain(['\0']) {
        if c.is_alphabetic() {
            word.push(c);
            continue;
        }
        if !word.is_empty() {
            total += letters(&word, english);
            word.clear();
        }
        total += match c {
            '\0' | ' ' => 0,
            c if c.is_ascii() => 1,
            c => c.len_utf8().min(3),
        };
    }
    total
}

/// Common English words are single tokens, unlike most inflected Turkish ones.
fn english(text: &str) -> bool {
    let (mut all, mut known) = (0, 0);
    for word in text.split(|c: char| !c.is_alphabetic()) {
        all += usize::from(!word.is_empty());
        known += usize::from(
            [
                "the", "The", "is", "are", "you", "and", "of", "to", "in", "it", "I", "that",
                "for", "my", "your",
            ]
            .contains(&word),
        );
    }
    known * 10 >= all && known > 0
}

fn letters(word: &str, english: bool) -> usize {
    let count = word.chars().count();
    if word.chars().any(|c| c >= '\u{250}') {
        return word.len();
    }
    // Acronyms and random codes split into short pieces.
    if word.chars().skip(1).filter(|c| c.is_uppercase()).count() > 1 {
        return (count * 2).div_ceil(3);
    }
    if english && word.is_ascii() {
        count.div_ceil(3)
    } else {
        (count * 5).div_ceil(12)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn estimates_cover_the_real_vocabulary_without_counting_bytes() {
        // Real counts from the published Qwen vocabulary.
        for (text, real) in [
            (
                "Yarın akşam arkadaşlarımla sinemaya gideceğim, hangi filmi önerirsin?",
                25,
            ),
            (
                "Şöyle bir plan yapabilirsin: önce konuları listele, sonra her gün iki saat çalış.",
                23,
            ),
            (
                "Bugun hava cok guzel, yuruyuse cikmak istiyorum ama nereye gidecegimi bilmiyorum.",
                33,
            ),
            (
                "The quick brown fox jumps over the lazy dog near the river bank.",
                14,
            ),
            ("KJHGF QWXZ PLMNB VCXZQ", 14),
            ("x=1;y=2;z=x+y*3-4/2", 15),
        ] {
            let guess = estimate(text);
            assert!(guess >= real, "{text}: {guess} < {real}");
            assert!(guess <= text.len(), "{text}: {guess}");
        }
        let turkish = "Şöyle bir plan yapabilirsin: önce konuları listele, sonra çalış.";
        assert!(estimate(turkish) * 5 < turkish.len() * 3);
        assert_eq!(estimate(""), 0);
    }
}
