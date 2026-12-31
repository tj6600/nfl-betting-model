"""strftime patterns that work on every OS.

'%-d' / '%-I' (no leading zero) only exist on Linux and Mac; Windows spells
them '%#d' / '%#I'. Wrap any pattern that uses them: t.strftime(tf('%-I:%M %p')).
"""
import os


def tf(pattern):
    return pattern.replace('%-', '%#') if os.name == 'nt' else pattern
