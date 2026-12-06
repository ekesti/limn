" Legacy Vim script configuration with "quotes" in comment
set nocompatible
set number relativenumber " enable "number" mode
set tabstop=4 shiftwidth=4 expandtab
setlocal clipboard+=unnamedplus listchars=tab:\ \ ,trail:· | set cursorline
setfiletype vim

" Variables, scopes, options, env, registers, and strings
let g:mapleader = ","
let g:airline#extensions#tabline#enabled = 1
let s:greeting = "Hello, \"Vim\"\nKey: \<C-n>" " trailing comment
let l:raw = 'It''s a literal string'
let b:did_ftplugin = v:true
let @+ = $MYVIMRC
let @" = 'saved'
let s:tw = &l:textwidth + &tabstop + 0x10

" Plugin setup and autoload calls
call plug#begin('~/.vim/plugged')
Plug 'tpope/vim-fugitive' " Git wrapper
call plug#end()

" Autocommands and mappings with keycodes
augroup MyAutoCmd
  autocmd!
  autocmd BufWritePre *.py call s:FormatBuffer()
augroup END

nnoremap <silent> <Leader>w :w<CR> " Save current file
inoremap <expr> <Tab> pumvisible() ? "\<C-n>" : "\<Tab>"
nmap <C-w> <Plug>(win-switch)

" Legacy function, dict literal, comparisons, control flow, and heredoc list
function! s:FormatBuffer() abort
  let l:opts = #{indent: 4, strict: v:false}
  try
    for l:i in range(1, 3)
      if l:opts.indent ==# 4 && s:greeting =~? '^hello'
        echom string(l:i)
      elseif l:i !=# 0 || a:0 > 0
        continue
      else
        break
      endif
    endfor
  catch /^Vim/
    echoerr v:exception
  finally
    unlet! l:opts
  endtry

  let l:lines =<< trim END
    first line
    second line
  END
  let l:raw_lines =<< END
    keep indented marker
    END
    still inside heredoc
END
  return l:lines
endfunction

" Vim9 script definitions and types
vim9script
# Vim9 comment with inline note
export def Summarize(items: list<string>, limit: number): bool
  var total: number = len(items) # inline Vim9 comment
  const ok = total <= limit && true
  return ok
enddef

class Point
  var x: number = 0
  var y: number = 0
endclass

" Embedded Lua and Python3 heredocs (named, trimmed, and omitted-marker '.')
lua << EOF
local greeting = "hello from lua"
for i = 1, 3 do
  print(greeting, i)
end
EOF

lua << trim
  local trimmed = true
  .
echo "after lua trim"

python3 << EOF
import vim
def count_lines():
    return len(vim.current.buffer)
EOF
