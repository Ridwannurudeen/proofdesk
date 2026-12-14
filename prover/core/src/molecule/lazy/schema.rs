
        extern crate alloc;
        use molecule::lazy_reader::{Cursor, Error, NUMBER_SIZE};
        use core::convert::TryInto;
# [derive (Clone)] pub struct Uint32 { pub cursor : Cursor , } impl From < Cursor > for Uint32 { fn from (cursor : Cursor) -> Self { Self { cursor } } }
impl Uint32 { pub fn len (& self) -> usize { 4 } }
impl Uint32 { pub fn get (& self , index : usize) -> Result < u8 , Error > { let cur = self . cursor . slice_by_offset (1usize * index , 1usize) ? ; cur . try_into () } }
impl Uint32 { pub fn verify (& self , _compatible : bool) -> Result < () , Error > { self . cursor . verify_fixed_size (4usize) ? ; ; Ok (()) } }
# [derive (Clone)] pub struct Bytes { pub cursor : Cursor , } impl From < Cursor > for Bytes { fn from (cursor : Cursor) -> Self { Self { cursor } } }
impl Bytes { pub fn len (& self) -> Result < usize , Error > { self . cursor . fixvec_length () } }
impl Bytes { pub fn get (& self , index : usize) -> Result < u8 , Error > { let cur = self . cursor . fixvec_slice_by_index (1usize , index) ? ; cur . try_into () } }
pub struct BytesIterator { cur : Bytes , index : usize , len : usize , } impl core :: iter :: Iterator for BytesIterator { type Item = u8 ; fn next (& mut self) -> Option < Self :: Item > { if self . index >= self . len { None } else { let res = self . cur . get (self . index) . unwrap () ; self . index += 1 ; Some (res) } } } impl core :: iter :: IntoIterator for Bytes { type Item = u8 ; type IntoIter = BytesIterator ; fn into_iter (self) -> Self :: IntoIter { let len = self . len () . unwrap () ; Self :: IntoIter { cur : self , index : 0 , len } } } pub struct BytesIteratorRef < 'a > { cur : & 'a Bytes , index : usize , len : usize } impl < 'a > core :: iter :: Iterator for BytesIteratorRef < 'a > { type Item = u8 ; fn next (& mut self) -> Option < Self :: Item > { if self . index >= self . len { None } else { let res = self . cur . get (self . index) . unwrap () ; self . index += 1 ; Some (res) } } } impl Bytes { pub fn iter (& self) -> BytesIteratorRef { let len = self . len () . unwrap () ; BytesIteratorRef { cur : & self , index : 0 , len } } }
impl Bytes { pub fn verify (& self , _compatible : bool) -> Result < () , Error > { self . cursor . verify_fixvec (1usize) ? ; Ok (()) } }
# [derive (Clone)] pub struct BytesVec { pub cursor : Cursor , } impl From < Cursor > for BytesVec { fn from (cursor : Cursor) -> Self { Self { cursor } } }
impl BytesVec { pub fn len (& self) -> Result < usize , Error > { self . cursor . dynvec_length () } }
impl BytesVec { pub fn get (& self , index : usize) -> Result < Cursor , Error > { let cur = self . cursor . dynvec_slice_by_index (index) ? ; cur . convert_to_rawbytes () } }
pub struct BytesVecIterator { cur : BytesVec , index : usize , len : usize , } impl core :: iter :: Iterator for BytesVecIterator { type Item = Cursor ; fn next (& mut self) -> Option < Self :: Item > { if self . index >= self . len { None } else { let res = self . cur . get (self . index) . unwrap () ; self . index += 1 ; Some (res) } } } impl core :: iter :: IntoIterator for BytesVec { type Item = Cursor ; type IntoIter = BytesVecIterator ; fn into_iter (self) -> Self :: IntoIter { let len = self . len () . unwrap () ; Self :: IntoIter { cur : self , index : 0 , len } } } pub struct BytesVecIteratorRef < 'a > { cur : & 'a BytesVec , index : usize , len : usize } impl < 'a > core :: iter :: Iterator for BytesVecIteratorRef < 'a > { type Item = Cursor ; fn next (& mut self) -> Option < Self :: Item > { if self . index >= self . len { None } else { let res = self . cur . get (self . index) . unwrap () ; self . index += 1 ; Some (res) } } } impl BytesVec { pub fn iter (& self) -> BytesVecIteratorRef { let len = self . len () . unwrap () ; BytesVecIteratorRef { cur : & self , index : 0 , len } } }
impl BytesVec { pub fn verify (& self , _compatible : bool) -> Result < () , Error > { self . cursor . verify_dynvec () ? ; ; Ok (()) } }
# [derive (Clone)] pub struct Pair { pub cursor : Cursor , } impl From < Cursor > for Pair { fn from (cursor : Cursor) -> Self { Pair { cursor } } }
impl Pair { pub fn a (& self) -> Result < u8 , Error > { let cur = self . cursor . table_slice_by_index (0usize) ? ; cur . try_into () } }
impl Pair { pub fn b (& self) -> Result < u32 , Error > { let cur = self . cursor . table_slice_by_index (1usize) ? ; cur . try_into () } }
impl Pair { pub fn verify (& self , compatible : bool) -> Result < () , Error > { self . cursor . verify_table (2usize , compatible) ? ; Ok (()) } }
# [derive (Clone)] pub struct Named { pub cursor : Cursor , } impl From < Cursor > for Named { fn from (cursor : Cursor) -> Self { Named { cursor } } }
impl Named { pub fn id (& self) -> Result < u32 , Error > { let cur = self . cursor . table_slice_by_index (0usize) ? ; cur . try_into () } }
impl Named { pub fn name (& self) -> Result < Cursor , Error > { let cur = self . cursor . table_slice_by_index (1usize) ? ; cur . convert_to_rawbytes () } }
impl Named { pub fn verify (& self , compatible : bool) -> Result < () , Error > { self . cursor . verify_table (2usize , compatible) ? ; Ok (()) } }
